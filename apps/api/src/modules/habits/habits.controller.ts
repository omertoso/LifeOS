import {recycle} from "../backup/recycle";
import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { isRealDay } from "@lifeos/shared";
import { HABIT_CADENCES, localDay, localMonth, firstDayOfMonth } from "@lifeos/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";

const CreateHabit = z.object({
  name: z.string().trim().min(1, "名称不能为空").max(60),
  emoji: z.string().max(8).default("🌱"),
  accent: z.string().max(16).default("#10b981"),
  cadence: z.enum(HABIT_CADENCES).default("daily"),
  weeklyGoal: z.number().int().min(1).max(7).nullish(),
});

const UpdateHabit = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  emoji: z.string().max(8).optional(),
  accent: z.string().max(16).optional(),
  cadence: z.enum(HABIT_CADENCES).optional(),
  weeklyGoal: z.number().int().min(1).max(7).nullish(),
  archived: z.boolean().optional(),
});

/** 最近 28 天的打卡日历窗口 */
const HISTORY_DAYS = 28;

@Controller("habits")
export class HabitsController {
  constructor(private readonly db: PrismaService) {}

  /** 习惯列表 + 近 28 天打卡 + 连续天数 / 本周次数 */
  @Get()
  async list() {
    const today = localDay();
    const since = dayShift(today, -(HISTORY_DAYS - 1));
    const weekStart = mondayOf(today);
    const monthStart = firstDayOfMonth(localMonth());

    const habits = await this.db.habit.findMany({
      where: { archived: false },
      orderBy: [{ sortOrder: "asc" }, { id: "desc" }],
      include: { checks: { where: { day: { gte: since } }, orderBy: { day: "desc" } } },
    });

    return habits.map((habit) => {
      const days = habit.checks.map((c) => c.day);
      const daySet = new Set(days);
      const streak = cadenceStreak(daySet, habit.cadence, habit.weeklyGoal ?? 1, today);
      return {
        id: habit.id,
        name: habit.name,
        emoji: habit.emoji,
        accent: habit.accent,
        cadence: habit.cadence,
        weeklyGoal: habit.weeklyGoal,
        checkedToday: daySet.has(today),
        streak,
        weekCount: days.filter((d) => d >= weekStart).length,
        monthCount: days.filter((d) => d >= monthStart).length,
        recentDays: days, // 近 28 天，降序
      };
    });
  }

  @Post()
  create(@Body(new ZodPipe(CreateHabit)) dto: z.infer<typeof CreateHabit>) {
    const { weeklyGoal, ...rest } = dto;
    return this.db.habit.create({
      data: {
        ...rest,
        weeklyGoal: dto.cadence === "weekly" ? (weeklyGoal ?? 3) : null,
      },
    });
  }

  @Patch(":id")
  async update(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(UpdateHabit)) dto: z.infer<typeof UpdateHabit>) {
    const { weeklyGoal, cadence } = dto;
    await this.db.habit.update({
      where: { id },
      data: {
        ...dto,
        // 切为 weekly 且未给目标时给默认值；切回 daily 清空目标
        ...(cadence === "weekly" && weeklyGoal == null ? { weeklyGoal: 3 } : {}),
        ...(cadence === "daily" ? { weeklyGoal: null } : {}),
      },
    });
    return this.db.habit.findUniqueOrThrow({ where: { id } });
  }

  /** 打卡 / 取消打卡（body.day 缺省为今天，可补打卡近 28 天） */
  @Post(":id/checks")
  async toggleCheck(
    @Param("id", ParseIntPipe) id: number,
    @Body(new ZodPipe(z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isRealDay, "日期不存在").optional() }))) body: { day?: string },
  ) {
    const day = body.day ?? localDay();
    const existing = await this.db.habitCheck.findUnique({
      where: { habitId_day: { habitId: id, day } },
    });
    if (existing) {
      await this.db.habitCheck.delete({ where: { id: existing.id } });
      return { day, checked: false };
    }
    await this.db.habitCheck.create({ data: { habitId: id, day } });
    return { day, checked: true };
  }

  @Delete(":id")
  async remove(@Param("id", ParseIntPipe) id: number) {
    return recycle(this.db,"habit",id);
  }
}

/** daily：从今天（容忍未打则从昨天）往回数连续天数；weekly：连续达标周数 */
function cadenceStreak(daySet: Set<string>, cadence: string, weeklyGoal: number, today: string): number {
  if (cadence === "daily") {
    let streak = 0;
    const cursor = new Date(`${today}T00:00:00`);
    if (!daySet.has(today)) cursor.setDate(cursor.getDate() - 1);
    for (;;) {
      const key = localDay(cursor);
      if (!daySet.has(key)) break;
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
  }
  // weekly：从本周起往前数连续达标（次数 >= weeklyGoal）的周数，最多看 4 周
  let weeks = 0;
  const cursor = new Date(`${today}T00:00:00`);
  for (let i = 0; i < 4; i++) {
    const monday = mondayOf(localDay(cursor));
    const sunday = dayShift(monday, 6);
    const count = [...daySet].filter((d) => d >= monday && d <= sunday).length;
    if (count < weeklyGoal) break;
    weeks += 1;
    cursor.setDate(cursor.getDate() - 7);
  }
  return weeks;
}

export function dayShift(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00`);
  d.setDate(d.getDate() + delta);
  return localDay(d);
}

export function mondayOf(day: string): string {
  const d = new Date(`${day}T00:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // 周一为一周开始
  return localDay(d);
}

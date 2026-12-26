import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post } from "@nestjs/common";
import { z } from "zod";
import { GOAL_STATUSES } from "@lifeos/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";

const CreateGoal = z.object({
  title: z.string().trim().min(1, "标题不能为空").max(120),
  why: z.string().trim().max(500).optional(),
  targetValue: z.number().int().min(1).max(100_000_000).default(100),
  unit: z.string().trim().max(10).optional(),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const UpdateGoal = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  why: z.string().trim().max(500).nullish(),
  targetValue: z.number().int().min(1).max(100_000_000).optional(),
  progressValue: z.number().int().min(0).optional(),
  unit: z.string().trim().max(10).nullish(),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  stage: z.enum(GOAL_STATUSES).optional(),
});

@Controller("goals")
export class GoalsController {
  constructor(private readonly db: PrismaService) {}

  /** 全部目标：进行中 → 已达成 → 已搁置 */
  @Get()
  list() {
    return this.db.goal.findMany({
      orderBy: [{ stage: "asc" }, { doneAt: "desc" }, { id: "desc" }],
      include: { progressHistory: { orderBy: { createdAt: "desc" }, take: 5 } },
    });
  }

  @Post()
  create(@Body(new ZodPipe(CreateGoal)) dto: z.infer<typeof CreateGoal>) {
    return this.db.goal.create({ data: dto });
  }

  @Patch(":id")
  async update(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(UpdateGoal)) dto: z.infer<typeof UpdateGoal>) {
    const current = await this.db.goal.findUniqueOrThrow({ where: { id } });
    await this.db.goal.update({
      where: { id },
      data: {
        ...dto,
        // 手动标记状态时同步完成时刻
        ...(dto.stage === "done" ? { doneAt: new Date() } : {}),
        ...(dto.stage && dto.stage !== "done" ? { doneAt: null } : {}),
      },
    });
    if (dto.progressValue != null && dto.progressValue !== current.progressValue) {
      await this.db.goalProgress.create({
        data: { goalId: id, delta: dto.progressValue - current.progressValue, valueAfter: dto.progressValue, source: "manual" },
      });
    }
    return this.db.goal.findUniqueOrThrow({ where: { id } });
  }

  /** 进度 ±delta；达到目标自动转 done，回落则恢复 active */
  @Post(":id/bump")
  async bump(
    @Param("id", ParseIntPipe) id: number,
    @Body(new ZodPipe(z.object({ delta: z.number().int().min(-1_000_000).max(1_000_000) }))) body: { delta: number },
  ) {
    const goal = await this.db.goal.findUniqueOrThrow({ where: { id } });
    const current = Math.max(0, Math.min(goal.targetValue, goal.progressValue + body.delta));
    const reached = current >= goal.targetValue;
    await this.db.$transaction(async (tx) => {
      await tx.goal.update({
        where: { id },
        data: {
          progressValue: current,
          stage: reached ? "done" : "active",
          doneAt: reached ? (goal.doneAt ?? new Date()) : null,
        },
      });
      if (current !== goal.progressValue) {
        await tx.goalProgress.create({ data: { goalId: id, delta: current - goal.progressValue, valueAfter: current } });
      }
    });
    return this.db.goal.findUniqueOrThrow({ where: { id } });
  }

  @Delete(":id")
  async remove(@Param("id", ParseIntPipe) id: number) {
    await this.db.entityLink.deleteMany({ where: { OR: [{ sourceType: "goal", sourceId: id }, { targetType: "goal", targetId: id }] } });
    await this.db.goal.delete({ where: { id } });
    return { ok: true };
  }
}

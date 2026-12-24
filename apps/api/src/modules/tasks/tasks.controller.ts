import type { TaskRecurrence } from "@prisma/client";
import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseIntPipe, Patch, Post, Query } from "@nestjs/common";
import { z } from "zod";
import {
  RECURRENCE_FREQS,
  TASK_PRIORITIES,
  isRealDay,
  nextDueFromToday,
  nextOccurrenceAfter,
  normalizeRecurrenceRule,
  occurrencesBetween,
  type RecurrenceRule,
} from "@lifeos/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";
import { hasSameRule, findTaskView, shapeTask as shape, TASK_INCLUDE } from "./task-view";
import { ruleFromRow, ruleToData } from "./recurrence";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式应为 YYYY-MM-DD").refine(isRealDay, "日期不存在");

const RecurrenceInput = z.object({
  freq: z.enum(RECURRENCE_FREQS),
  weekdays: z.array(z.number().int().min(1).max(7)).max(7).optional(),
  monthDay: z.number().int().min(1).max(31).optional(),
  startDay: Day.optional(),
  endDay: Day.nullish(),
});
type RecurrenceInput = z.infer<typeof RecurrenceInput>;

/** 把接口入参整理成合法规则；开始日缺省取 fallbackStart（新建 = 今天，编辑 = 原开始日） */
function resolveRule(input: RecurrenceInput, fallbackStart: string): RecurrenceRule {
  const startDay = input.startDay ?? fallbackStart;
  if (input.endDay && input.endDay < startDay) throw new BadRequestException("结束日期不能早于开始日期");
  if (input.freq === "weekly" && !(input.weekdays ?? []).length) throw new BadRequestException("每周循环至少要选一天");
  if (input.freq === "monthly" && input.monthDay == null) throw new BadRequestException("每月循环需要指定日期");
  return normalizeRecurrenceRule({
    freq: input.freq,
    weekdays: input.weekdays,
    monthDay: input.monthDay ?? null,
    startDay,
    endDay: input.endDay ?? null,
  });
}

const CreateTask = z.object({
  title: z.string().trim().min(1, "标题不能为空").max(200),
  notes: z.string().max(2000).nullish(),
  priority: z.enum(TASK_PRIORITIES).default("normal"),
  tag: z.string().trim().max(20).nullish(),
  dueDay: Day.nullish(),
  recurrence: RecurrenceInput.nullish(),
  projectId: z.number().int().positive().nullish(),
  milestoneId: z.number().int().positive().nullish(),
  parentId: z.number().int().positive().nullish(),
  stage: z.enum(["todo", "doing"]).default("todo"),
});

const UpdateTask = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  notes: z.string().max(2000).nullish(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  tag: z.string().trim().max(20).nullish(),
  dueDay: Day.nullish(),
  recurrence: RecurrenceInput.nullish(),
  projectId: z.number().int().positive().nullish(),
  milestoneId: z.number().int().positive().nullish(),
  parentId: z.number().int().positive().nullish(),
  stage: z.enum(["todo", "doing"]).optional(),
});

const PRIORITY_RANK: Record<string, number> = { high: 0, normal: 1, low: 2 };

/** 字符串优先级在 SQLite 里是字典序（normal < high），按业务秩排 */
function byPriority(a: { priority: string }, b: { priority: string }): number {
  return (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** 任务树的最大层数（顶层任务算第 1 层）。个人工作台不需要无限深。 */
const MAX_DEPTH = 6;

/** 本地时区当天的 YYYY-MM-DD */
function localDay(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** "2026-11" → 该月最后一天的 YYYY-MM-DD */
function monthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(y, m, 0);
  return `${y}-${String(m).padStart(2, "0")}-${String(last.getDate()).padStart(2, "0")}`;
}

@Controller("tasks")
export class TasksController {
  constructor(private readonly db: PrismaService) {}

  /**
   * view=open 未完成 / done 已完成 / all 全部；projectId / milestoneId 可筛选。
   * 顶层与子任务都返回（带 parentId），前端自行组树。
   */
  @Get()
  async list(
    @Query("view") view?: string,
    @Query("tag") tag?: string,
    @Query("projectId") projectId?: string,
    @Query("milestoneId") milestoneId?: string,
  ) {
    const where = {
      ...(view === "open" ? { doneAt: null } : {}),
      ...(view === "done" ? { NOT: { doneAt: null } } : {}),
      ...(tag ? { tag } : {}),
      ...(projectId === "none" ? { projectId: null } : projectId ? { projectId: Number(projectId) } : {}),
      ...(milestoneId ? { milestoneId: Number(milestoneId) } : {}),
    };
    const rows = await this.db.task.findMany({
      where,
      orderBy: [{ doneAt: "asc" }, { createdAt: "desc" }],
      include: TASK_INCLUDE,
      take: 1000,
    });
    return rows.sort((a, b) => {
      const doneDiff = Number(Boolean(a.doneAt)) - Number(Boolean(b.doneAt));
      return doneDiff || byPriority(a, b) || b.createdAt.getTime() - a.createdAt.getTime();
    }).map(shape);
  }

  @Post()
  async create(@Body(new ZodPipe(CreateTask)) dto: z.infer<typeof CreateTask>) {
    const placement = await this.resolvePlacement(dto);
    const today = localDay();
    const rule = dto.recurrence ? resolveRule(dto.recurrence, today) : null;
    let dueDay = dto.dueDay;
    if (rule) {
      dueDay = nextDueFromToday(rule, today);
      if (!dueDay) throw new BadRequestException("结束日期之前没有可执行的日期");
    }
    const created = await this.db.task.create({
      data: {
        title: dto.title,
        notes: dto.notes,
        priority: dto.priority,
        tag: dto.tag,
        dueDay,
        stage: dto.stage,
        ...placement,
        ...(rule ? { recurrence: { create: ruleToData(rule) } } : {}),
      },
      include: TASK_INCLUDE,
    });
    return shape(created);
  }

  /**
   * 日历月视图：普通任务按 dueDay，循环任务按重复规则展开本月每一次执行；
   * 循环任务只有「本次是否完成 / 跳过 / 错过」状态，不把未来执行日写成任务行。
   * 逾期横幅只统计普通未完成任务，循环任务在列表里始终只保留一条并标注逾期。
   */
  @Get("calendar")
  async calendar(@Query("month") month?: string) {
    const m = month && MONTH_RE.test(month) ? month : localDay().slice(0, 7);
    const start = `${m}-01`;
    const end = monthEnd(m);
    const today = localDay();
    const [normalRows, recurringRows] = await Promise.all([
      this.db.task.findMany({
        where: {
          recurrence: { is: null },
          OR: [
            { dueDay: { gte: start, lte: end } },
            { dueDay: { lt: start }, doneAt: null },
          ],
        },
        orderBy: [{ dueDay: "asc" }, { createdAt: "desc" }],
        include: TASK_INCLUDE,
        take: 500,
      }),
      this.db.task.findMany({
        where: {
          recurrence: {
            is: {
              startDay: { lte: end },
              OR: [{ endDay: null }, { endDay: { gte: start } }],
            },
          },
        },
        include: {
          ...TASK_INCLUDE,
          occurrences: { where: { day: { gte: start, lte: end } } },
        },
        take: 500,
      }),
    ]);

    const normalTasks = normalRows.map(shape);
    const virtualTasks: Record<string, unknown>[] = [];
    for (const row of recurringRows) {
      if (!row.recurrence) continue;
      const rule = ruleFromRow(row.recurrence);
      const base = shape(row);
      const logs = new Map(row.occurrences.map((o) => [o.day, o]));
      for (const day of occurrencesBetween(rule, start, end)) {
        const log = logs.get(day);
        const occurrenceStatus = log ? log.status : day < today ? "missed" : "planned";
        virtualTasks.push({
          ...base,
          dueDay: day,
          occurrenceDay: day,
          occurrenceStatus,
          doneAt: log?.status === "done" ? log.actedAt.toISOString() : null,
        });
      }
    }

    const tasks = [...normalTasks, ...virtualTasks].sort((a, b) => {
      const ad = (a as { dueDay?: string | null }).dueDay ?? "";
      const bd = (b as { dueDay?: string | null }).dueDay ?? "";
      return ad === bd ? 0 : ad < bd ? -1 : 1;
    });
    const overdueOpen = normalRows.filter((t) => t.dueDay && t.dueDay < today && !t.doneAt).map(shape);
    return {
      month: m,
      today,
      bounds: { start, end },
      tasks,
      overdueOpen,
    };
  }

  /** 逾期任务一键顺延到指定日（默认今天），只动未完成的普通任务；循环任务应按规律执行或跳过本次 */
  @Post("postpone-overdue")
  async postponeOverdue(@Body(new ZodPipe(z.object({ toDay: Day.optional() }))) dto: { toDay?: string }) {
    const toDay = dto.toDay ?? localDay();
    const due = await this.db.task.findMany({
      where: { doneAt: null, dueDay: { lt: toDay, not: null }, recurrence: { is: null } },
      select: { id: true },
    });
    const res = await this.db.task.updateMany({
      where: { id: { in: due.map((t) => t.id) } },
      data: { dueDay: toDay },
    });
    return { moved: res.count, toDay };
  }

  @Patch(":id")
  async update(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(UpdateTask)) dto: z.infer<typeof UpdateTask>) {
    const current = await this.db.task.findUnique({ where: { id }, include: { recurrence: true } });
    if (!current) throw new NotFoundException("任务不存在");

    const { projectId, milestoneId, parentId, dueDay, recurrence: recurrenceInput, ...fields } = dto;

    // 归属是否变化：三项里任何一项被显式传入就重新解析
    const placementChanged = projectId !== undefined || milestoneId !== undefined || parentId !== undefined;
    let placement: { projectId: number | null; milestoneId: number | null; parentId: number | null } | null = null;
    if (placementChanged) {
      placement = await this.resolvePlacement(
        {
          projectId: projectId !== undefined ? projectId : current.projectId,
          // 换了项目却没说里程碑怎么处理 → 自动摘掉原来那个（它不属于新项目）
          milestoneId: milestoneId !== undefined ? milestoneId : projectId !== undefined ? null : current.milestoneId,
          parentId: parentId !== undefined ? parentId : current.parentId,
        },
        id,
      );
    }

    const today = localDay();
    let nextDueDay: string | null | undefined = dueDay;
    let nextDoneAt: Date | null | undefined;
    let recurrenceOp: { delete: true } | { create: ReturnType<typeof ruleToData> } | { update: ReturnType<typeof ruleToData> } | undefined;
    let clearHistory = false;

    if (recurrenceInput !== undefined) {
      if (recurrenceInput === null) {
        // 从循环任务改回普通任务：去掉规则与执行记录，日期沿用当前下一次执行日 / 显式传入的日期
        if (current.recurrence) {
          recurrenceOp = { delete: true };
          clearHistory = true;
          if (nextDueDay === undefined) nextDueDay = current.dueDay;
          if (current.doneAt) nextDoneAt = null;
        }
      } else {
        const rule = resolveRule(recurrenceInput, current.recurrence?.startDay ?? today);
        if (!hasSameRule(rule, current)) {
          // 改规则 / 延长结束日：从今天起找下一个「还没有完成或跳过记录」的执行日
          const taken = new Set(
            (await this.db.taskOccurrence.findMany({ where: { taskId: id }, select: { day: true } })).map((o) => o.day),
          );
          let next = nextDueFromToday(rule, today);
          while (next && taken.has(next)) next = nextOccurrenceAfter(rule, next);
          if (next) {
            nextDueDay = next;
            nextDoneAt = null;
          } else {
            // 新规则已经没有未来执行日：保留最后一次日期并结束系列
            nextDueDay = rule.endDay ?? current.dueDay;
            nextDoneAt = current.doneAt ?? new Date();
          }
          recurrenceOp = current.recurrence ? { update: ruleToData(rule) } : { create: ruleToData(rule) };
        }
      }
    } else if (current.recurrence && dueDay !== undefined && dueDay !== current.dueDay) {
      throw new BadRequestException("循环任务的日期由重复规则决定，请修改重复设置");
    }

    const updated = await this.db.task.update({
      where: { id },
      data: {
        ...fields,
        ...(nextDueDay !== undefined ? { dueDay: nextDueDay } : {}),
        ...(nextDoneAt !== undefined ? { doneAt: nextDoneAt } : {}),
        ...(placement ?? {}),
        ...(recurrenceOp ? { recurrence: recurrenceOp } : {}),
      },
      include: TASK_INCLUDE,
    });
    if (clearHistory) await this.db.taskOccurrence.deleteMany({ where: { taskId: id } });

    // 父任务的归属变了，子孙任务跟着走，保证整棵树始终在同一个项目/里程碑下
    if (placement && (placement.projectId !== current.projectId || placement.milestoneId !== current.milestoneId)) {
      await this.syncDescendants(id, placement.projectId, placement.milestoneId);
      return await findTaskView(this.db, id);
    }
    return shape(updated);
  }

  /** 勾选完成 / 撤回重开；循环任务 = 完成本次并推进到下一次执行日 */
  @Post(":id/toggle")
  async toggle(@Param("id", ParseIntPipe) id: number) {
    const task = await this.db.task.findUniqueOrThrow({ where: { id }, include: { recurrence: true } });
    if (task.recurrence) {
      if (task.doneAt) throw new BadRequestException("循环任务已结束，可编辑重复设置重新开启");
      return this.settleRecurring(task.id, task.dueDay, task.recurrence, "done");
    }
    const updated = await this.db.task.update({
      where: { id },
      data: { doneAt: task.doneAt ? null : new Date() },
    });
    return { id: updated.id, doneAt: updated.doneAt };
  }

  /** 跳过本次循环：不记为完成，只把这一次跳过去；最后一次跳过即结束系列 */
  @Post(":id/skip")
  async skip(@Param("id", ParseIntPipe) id: number) {
    const task = await this.db.task.findUniqueOrThrow({ where: { id }, include: { recurrence: true } });
    if (!task.recurrence) throw new BadRequestException("只有循环任务可以跳过本次");
    if (task.doneAt) throw new BadRequestException("循环任务已结束");
    return this.settleRecurring(task.id, task.dueDay, task.recurrence, "skipped");
  }

  /** 记录本次结果（完成 / 跳过），再把下一次执行日推进到「计划日与今天中较晚者」之后 */
  private async settleRecurring(
    taskId: number,
    plannedDay: string | null,
    recurrence: TaskRecurrence,
    status: "done" | "skipped",
  ) {
    if (!plannedDay) throw new BadRequestException("循环任务缺少下一次执行日");
    const rule = ruleFromRow(recurrence);
    const today = localDay();
    const actedAt = new Date();
    await this.db.taskOccurrence.upsert({
      where: { taskId_day: { taskId, day: plannedDay } },
      create: { taskId, day: plannedDay, status, actedAt },
      update: { status, actedAt },
    });
    const anchor = plannedDay > today ? plannedDay : today;
    const next = nextOccurrenceAfter(rule, anchor);
    const updated = await this.db.task.update({
      where: { id: taskId },
      data: { dueDay: next ?? plannedDay, doneAt: next ? null : actedAt },
    });
    return {
      id: updated.id,
      doneAt: updated.doneAt,
      nextDueDay: next,
      ended: !next,
      status,
      recurring: true,
    };
  }

  @Delete(":id")
  async remove(@Param("id", ParseIntPipe) id: number) {
    await this.db.task.delete({ where: { id } }); // 子任务的 parentId 置空，降级为顶层任务
    return { ok: true };
  }

  /** 标签汇总（前端筛选下拉用） */
  @Get("tags")
  async tags() {
    const rows = await this.db.task.findMany({
      where: { tag: { not: null } },
      distinct: ["tag"],
      select: { tag: true },
    });
    return rows.map((r) => r.tag).filter((t): t is string => Boolean(t));
  }

  /** 单条任务（编辑时取最新值，含循环执行历史）。静态路径 calendar / tags / postpone-overdue 都排在它前面，不会被当成 id */
  @Get(":id")
  async one(@Param("id", ParseIntPipe) id: number) {
    const [row, occurrences] = await Promise.all([
      findTaskView(this.db, id),
      this.db.taskOccurrence.findMany({ where: { taskId: id }, orderBy: [{ day: "desc" }, { id: "desc" }] }),
    ]);
    if (!row) throw new NotFoundException("任务不存在");
    return {
      ...row,
      occurrences: occurrences.map((o) => ({ day: o.day, status: o.status, actedAt: o.actedAt })),
    };
  }

  /**
   * 解析任务归属（项目 / 里程碑 / 上级任务）。规则：
   * - 挂了上级任务：项目与里程碑一律继承父任务，调用方给的 projectId/milestoneId 不作数；
   * - 只挂里程碑：里程碑属于哪个项目，任务就属于哪个项目（显式传了不一致的项目 → 报错）；
   * - 都没挂：按传入的 projectId 走，可以是散落在收集箱里的无归属任务。
   * existingId 用于改动已有任务时防环与限深。
   */
  private async resolvePlacement(
    input: { projectId?: number | null; milestoneId?: number | null; parentId?: number | null },
    existingId?: number,
  ): Promise<{ projectId: number | null; milestoneId: number | null; parentId: number | null }> {
    if (input.parentId != null) {
      const parent = await this.db.task.findUnique({
        where: { id: input.parentId },
        select: { id: true, projectId: true, milestoneId: true, parentId: true },
      });
      if (!parent) throw new NotFoundException("上级任务不存在");

      if (existingId != null) {
        const all = await this.db.task.findMany({ select: { id: true, parentId: true } });
        const parentOf = new Map(all.map((t) => [t.id, t.parentId]));
        // 向上走：撞到自己就是成环
        for (let cur: number | null = parent.id; cur != null; cur = parentOf.get(cur) ?? null) {
          if (cur === existingId) throw new BadRequestException("不能把任务挂到它自己的子任务下面");
        }
        const depthOf = (start: number): number => {
          let d = 1;
          for (let cur = parentOf.get(start) ?? null; cur != null; cur = parentOf.get(cur) ?? null) d++;
          return d;
        };
        // 被移动任务自身的子树深度
        const childrenOf = new Map<number, number[]>();
        for (const t of all) {
          if (t.parentId == null) continue;
          const arr = childrenOf.get(t.parentId) ?? [];
          arr.push(t.id);
          childrenOf.set(t.parentId, arr);
        }
        const subtreeDepth = (root: number): number => {
          const kids = childrenOf.get(root) ?? [];
          return 1 + (kids.length ? Math.max(...kids.map(subtreeDepth)) : 0);
        };
        const own = existingId != null ? subtreeDepth(existingId) : 1;
        if (depthOf(parent.id) + own > MAX_DEPTH) {
          throw new BadRequestException(`任务层级最多 ${MAX_DEPTH} 层`);
        }
      }
      return { parentId: parent.id, projectId: parent.projectId, milestoneId: parent.milestoneId };
    }

    if (input.milestoneId != null) {
      const milestone = await this.db.milestone.findUnique({ where: { id: input.milestoneId } });
      if (!milestone) throw new NotFoundException("里程碑不存在");
      if (input.projectId != null && input.projectId !== milestone.projectId) {
        throw new BadRequestException("这个里程碑不属于所选项目");
      }
      return { parentId: null, projectId: milestone.projectId, milestoneId: milestone.id };
    }

    return { parentId: null, projectId: input.projectId ?? null, milestoneId: null };
  }

  /** 把某任务的全部子孙同步到指定的项目 / 里程碑 */
  private async syncDescendants(rootId: number, projectId: number | null, milestoneId: number | null): Promise<void> {
    const all = await this.db.task.findMany({ where: { parentId: { not: null } }, select: { id: true, parentId: true } });
    const childrenOf = new Map<number, number[]>();
    for (const t of all) {
      const arr = childrenOf.get(t.parentId as number) ?? [];
      arr.push(t.id);
      childrenOf.set(t.parentId as number, arr);
    }
    const ids: number[] = [];
    const walk = (id: number) => {
      for (const child of childrenOf.get(id) ?? []) {
        ids.push(child);
        walk(child);
      }
    };
    walk(rootId);
    if (ids.length) {
      await this.db.task.updateMany({ where: { id: { in: ids } }, data: { projectId, milestoneId } });
    }
  }
}

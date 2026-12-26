import { Body, Controller, Delete, Get, NotFoundException, Param, ParseIntPipe, Patch, Post } from "@nestjs/common";
import { isRealDay } from "@lifeos/shared";
import { z } from "zod";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";
import { TASK_INCLUDE, shapeTask } from "../tasks/task-view";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式应为 YYYY-MM-DD").refine(isRealDay, "日期不存在");

const CreateProject = z.object({
  name: z.string().trim().min(1, "名称不能为空").max(120),
  status: z.enum(["idea", "active", "paused", "done"]).default("active"),
  nextAction: z.string().trim().max(200).nullish(),
  dueDay: Day.nullish(),
  entryUrl: z.string().trim().max(500).nullish(),
  note: z.string().max(1000).nullish(),
});

const UpdateProject = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  status: z.enum(["idea", "active", "paused", "done"]).optional(),
  nextAction: z.string().trim().max(200).nullish(),
  dueDay: Day.nullish(),
  entryUrl: z.string().trim().max(500).nullish(),
  note: z.string().trim().max(1000).nullish(),
});

const CreateMilestone = z.object({
  title: z.string().trim().min(1, "里程碑名称不能为空").max(120),
  dueDay: Day.nullish(),
  note: z.string().max(500).nullish(),
  predecessorId: z.number().int().positive().nullish(),
});

const UpdateMilestone = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  dueDay: Day.nullish(),
  note: z.string().trim().max(500).nullish(),
  sortOrder: z.number().int().optional(),
  predecessorId: z.number().int().positive().nullish(),
  /** 显式标记达成 / 取消达成 */
  done: z.boolean().optional(),
});

/** 项目状态字典序不符合业务顺序，按秩排 */
const STATUS_RANK: Record<string, number> = { active: 0, idea: 1, paused: 2, done: 3 };

interface TaskAgg {
  taskTotal: number;
  taskDone: number;
  taskOpen: number;
  doingCount: number;
  /** 0–100；没有任务时为 0（不编造完成度） */
  progress: number;
}
interface MilestoneAgg {
  taskTotal: number;
  taskDone: number;
  taskOpen: number;
  percent: number;
}
interface ProjectAgg extends TaskAgg {
  milestoneTotal: number;
  milestoneDone: number;
}

const pct = (done: number, total: number) => (total ? Math.round((done / total) * 100) : 0);

/**
 * 进度汇总：项目下所有任务（含子任务）按完成数算完成度，
 * 里程碑按其下任务的完成数算完成度。一次拉全量相关行后在内存里聚合 ——
 * 个人数据量下这比逐个项目发 count 查询快得多。
 */
async function aggregate(db: PrismaService, projectId?: number) {
  const where = projectId != null ? { projectId } : {};
  const [tasks, milestones] = await Promise.all([
    db.task.findMany({ where: projectId == null ? { projectId: { not: null } } : where, select: { id: true, projectId: true, milestoneId: true, doneAt: true, stage: true } }),
    db.milestone.findMany({ where, select: { id: true, projectId: true, doneAt: true } }),
  ]);

  const byProject = new Map<number, { taskTotal: number; taskDone: number; doingCount: number; milestoneTotal: number; milestoneDone: number }>();
  const byMilestone = new Map<number, { taskTotal: number; taskDone: number }>();
  const proj = (id: number | null) => {
    if (id == null) return null;
    let a = byProject.get(id);
    if (!a) byProject.set(id, (a = { taskTotal: 0, taskDone: 0, doingCount: 0, milestoneTotal: 0, milestoneDone: 0 }));
    return a;
  };

  for (const t of tasks) {
    const a = proj(t.projectId);
    if (a) {
      a.taskTotal++;
      if (t.doneAt) a.taskDone++;
      else if (t.stage === "doing") a.doingCount++;
    }
    if (t.milestoneId != null) {
      let m = byMilestone.get(t.milestoneId);
      if (!m) byMilestone.set(t.milestoneId, (m = { taskTotal: 0, taskDone: 0 }));
      m.taskTotal++;
      if (t.doneAt) m.taskDone++;
    }
  }
  for (const m of milestones) {
    const a = proj(m.projectId);
    if (a) {
      a.milestoneTotal++;
      if (m.doneAt) a.milestoneDone++;
    }
  }
  return { byProject, byMilestone };
}

function projectAgg(a: { taskTotal: number; taskDone: number; doingCount: number; milestoneTotal: number; milestoneDone: number } | undefined): ProjectAgg {
  const taskTotal = a?.taskTotal ?? 0;
  const taskDone = a?.taskDone ?? 0;
  return {
    taskTotal,
    taskDone,
    taskOpen: taskTotal - taskDone,
    doingCount: a?.doingCount ?? 0,
    progress: pct(taskDone, taskTotal),
    milestoneTotal: a?.milestoneTotal ?? 0,
    milestoneDone: a?.milestoneDone ?? 0,
  };
}

function milestoneAgg<T extends object>(m: T, a: { taskTotal: number; taskDone: number } | undefined) {
  const taskTotal = a?.taskTotal ?? 0;
  const taskDone = a?.taskDone ?? 0;
  return { ...m, taskTotal, taskDone, taskOpen: taskTotal - taskDone, percent: pct(taskDone, taskTotal) };
}

/** 里程碑排序：有截止日的在前（早的在前），其次手动排序，最后按创建先后 */
function sortMilestones<T extends { dueDay: string | null; sortOrder: number; id: number }>(rows: T[]): T[] {
  return rows.sort((a, b) => {
    if (a.dueDay && b.dueDay && a.dueDay !== b.dueDay) return a.dueDay < b.dueDay ? -1 : 1;
    if (a.dueDay !== b.dueDay) return a.dueDay ? -1 : 1;
    return a.sortOrder - b.sortOrder || a.id - b.id;
  });
}

@Controller("projects")
export class ProjectsController {
  constructor(private readonly db: PrismaService) {}

  private async validatePredecessor(projectId: number, predecessorId: number | null) {
    if (predecessorId == null) return;
    let cursor: number | null = predecessorId;
    const visited = new Set<number>();
    while (cursor != null) {
      if (visited.has(cursor)) throw new NotFoundException("里程碑依赖不能形成循环");
      visited.add(cursor);
      const milestone: { projectId: number; predecessorId: number | null } | null = await this.db.milestone.findUnique({
        where: { id: cursor }, select: { projectId: true, predecessorId: true },
      });
      if (!milestone || milestone.projectId !== projectId) throw new NotFoundException("前置里程碑必须属于同一项目");
      cursor = milestone.predecessorId;
    }
  }

  /** 项目档案 + 每个项目：任务进度（含子任务）/ 进行中数量 / 里程碑进度 / 累计收支 */
  @Get()
  async list() {
    const [projects, ledger, agg] = await Promise.all([
      this.db.project.findMany({ orderBy: { createdAt: "desc" } }),
      this.db.ledgerEntry.groupBy({ by: ["projectId", "kind"], where: { projectId: { not: null } }, _sum: { cents: true } }),
      aggregate(this.db),
    ]);
    const money = new Map<number, { income: number; expense: number }>();
    for (const e of ledger) {
      if (e.projectId == null) continue;
      const m = money.get(e.projectId) ?? { income: 0, expense: 0 };
      if (e.kind === "income") m.income += e._sum.cents ?? 0;
      else m.expense += e._sum.cents ?? 0;
      money.set(e.projectId, m);
    }
    return projects
      .map((p) => {
        const m = money.get(p.id) ?? { income: 0, expense: 0 };
        return {
          id: p.id,
          name: p.name,
          status: p.status,
          nextAction: p.nextAction,
          dueDay: p.dueDay,
          entryUrl: p.entryUrl,
          note: p.note,
          createdAt: p.createdAt,
          ...projectAgg(agg.byProject.get(p.id)),
          incomeYuan: m.income / 100,
          expenseYuan: m.expense / 100,
          profitYuan: (m.income - m.expense) / 100,
        };
      })
      .sort((a, b) => (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9) || b.id - a.id);
  }

  /** 某项目的里程碑列表（带各自的任务进度） */
  @Get(":id/milestones")
  async milestones(@Param("id", ParseIntPipe) id: number) {
    await this.requireProject(id);
    const [rows, agg] = await Promise.all([this.db.milestone.findMany({ where: { projectId: id } }), aggregate(this.db, id)]);
    return sortMilestones(rows).map((m) => milestoneAgg(m, agg.byMilestone.get(m.id)));
  }

  @Post(":id/milestones")
  async createMilestone(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(CreateMilestone)) dto: z.infer<typeof CreateMilestone>) {
    await this.requireProject(id);
    await this.validatePredecessor(id, dto.predecessorId ?? null);
    const last = await this.db.milestone.findFirst({ where: { projectId: id }, orderBy: { sortOrder: "desc" }, select: { sortOrder: true } });
    return this.db.milestone.create({ data: { ...dto, projectId: id, sortOrder: (last?.sortOrder ?? 0) + 1 } });
  }

  /**
   * 项目工作区：项目本体 + 里程碑（带进度）+ 全部任务（含子任务，带层级关联）+ 账单。
   * 前端在这一份数据上组任务树、看板和进度条。
   */
  @Get(":id")
  async detail(@Param("id", ParseIntPipe) id: number) {
    const project = await this.requireProject(id);
    const [tasks, entries, milestoneRows, agg, ledgerSums] = await Promise.all([
      this.db.task.findMany({ where: { projectId: id }, orderBy: { createdAt: "desc" }, include: TASK_INCLUDE }),
      this.db.ledgerEntry.findMany({ where: { projectId: id }, orderBy: { spentOn: "desc" }, take: 200 }),
      this.db.milestone.findMany({ where: { projectId: id } }),
      aggregate(this.db, id),
      // 收支用 SQL 聚合全量账单，不受上面列表 take 的截断影响
      this.db.ledgerEntry.groupBy({ by: ["kind"], where: { projectId: id }, _sum: { cents: true } }),
    ]);
    const incomeCents = ledgerSums.find((g) => g.kind === "income")?._sum.cents ?? 0;
    const expenseCents = ledgerSums.find((g) => g.kind === "expense")?._sum.cents ?? 0;
    return {
      project: {
        ...project,
        ...projectAgg(agg.byProject.get(id)),
        incomeYuan: incomeCents / 100,
        expenseYuan: expenseCents / 100,
        profitYuan: (incomeCents - expenseCents) / 100,
      },
      milestones: sortMilestones(milestoneRows).map((m) => milestoneAgg(m, agg.byMilestone.get(m.id))),
      tasks: tasks.map(shapeTask),
      entries,
    };
  }

  @Post()
  create(@Body(new ZodPipe(CreateProject)) dto: z.infer<typeof CreateProject>) {
    return this.db.project.create({ data: dto });
  }

  @Patch(":id")
  async update(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(UpdateProject)) dto: z.infer<typeof UpdateProject>) {
    await this.requireProject(id);
    await this.db.project.update({ where: { id }, data: dto });
    return this.db.project.findUniqueOrThrow({ where: { id } });
  }

  @Delete(":id")
  async remove(@Param("id", ParseIntPipe) id: number) {
    await this.requireProject(id);
    await this.db.entityLink.deleteMany({ where: { OR: [{ sourceType: "project", sourceId: id }, { targetType: "project", targetId: id }] } });
    // 任务与账单上的 projectId 置空（保留记录），任务同时摘掉里程碑；再删项目与它的里程碑
    await this.db.task.updateMany({ where: { projectId: id }, data: { projectId: null, milestoneId: null } });
    await this.db.ledgerEntry.updateMany({ where: { projectId: id }, data: { projectId: null } });
    await this.db.milestone.deleteMany({ where: { projectId: id } });
    await this.db.project.delete({ where: { id } });
    return { ok: true };
  }

  private async requireProject(id: number) {
    const project = await this.db.project.findUnique({ where: { id } });
    if (!project) throw new NotFoundException("项目不存在");
    return project;
  }
}

@Controller("milestones")
export class MilestonesController {
  constructor(private readonly db: PrismaService) {}

  @Patch(":id")
  async update(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(UpdateMilestone)) dto: z.infer<typeof UpdateMilestone>) {
    const { done, ...rest } = dto;
    const current = await this.db.milestone.findUniqueOrThrow({ where: { id } });
    if (rest.predecessorId !== undefined) await this.validatePredecessor(current.projectId, rest.predecessorId, id);
    await this.db.milestone.update({
      where: { id },
      data: { ...rest, ...(done === undefined ? {} : { doneAt: done ? new Date() : null }) },
    });
    return this.db.milestone.findUniqueOrThrow({ where: { id } });
  }

  private async validatePredecessor(projectId: number, predecessorId: number | null, selfId: number) {
    if (predecessorId == null) return;
    if (predecessorId === selfId) throw new NotFoundException("里程碑不能依赖自身");
    let cursor: number | null = predecessorId;
    const visited = new Set<number>();
    while (cursor != null) {
      if (cursor === selfId || visited.has(cursor)) throw new NotFoundException("里程碑依赖不能形成循环");
      visited.add(cursor);
      const milestone: { projectId: number; predecessorId: number | null } | null = await this.db.milestone.findUnique({
        where: { id: cursor }, select: { projectId: true, predecessorId: true },
      });
      if (!milestone || milestone.projectId !== projectId) throw new NotFoundException("前置里程碑必须属于同一项目");
      cursor = milestone.predecessorId;
    }
  }

  /** 标记达成 / 取消达成 */
  @Post(":id/toggle")
  async toggle(@Param("id", ParseIntPipe) id: number) {
    const m = await this.db.milestone.findUniqueOrThrow({ where: { id } });
    return this.db.milestone.update({ where: { id }, data: { doneAt: m.doneAt ? null : new Date() } });
  }

  /** 删除里程碑：其下任务保留，只是不再挂在任何里程碑上 */
  @Delete(":id")
  async remove(@Param("id", ParseIntPipe) id: number) {
    await this.db.task.updateMany({ where: { milestoneId: id }, data: { milestoneId: null } });
    await this.db.milestone.delete({ where: { id } });
    return { ok: true };
  }
}

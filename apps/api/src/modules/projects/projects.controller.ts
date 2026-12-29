import {nextTaskLink} from "./next-task";
import { projectRemovalImpact, recycle } from "../backup/recycle";
import { BadRequestException, ConflictException, Body, Controller, Delete, Get, NotFoundException, Param, ParseIntPipe, Patch, Post, Query } from "@nestjs/common";
import { dayDiff, isRealDay, localDay } from "@lifeos/shared";
import { z } from "zod";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";
import { TASK_INCLUDE, shapeTask } from "../tasks/task-view";
import { activeBlockers, taskEdges } from "../tasks/dependencies";
import { pausedDeadline } from "./pause";
import { completionExceptions } from "../tasks/hierarchy-completion";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式应为 YYYY-MM-DD").refine(isRealDay, "日期不存在");

const NextTask = z.object({
  taskId:z.number().int().positive().nullable(),
  expected:z.number().int().positive().nullable()
});

const CreateProject = z.object({
  name: z.string().trim().min(1, "名称不能为空").max(120),
  status: z.enum(["idea", "active", "paused", "done", "archived"]).default("active"),
  nextAction: z.string().trim().max(200).nullish(),
  dueDay: Day.nullish(),
  entryUrl: z.string().trim().max(500).nullish(),
  note: z.string().max(1000).nullish(),
});

const UpdateProject = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  status: z.enum(["idea", "active", "paused", "done", "archived"]).optional(),
  holdTaskIds: z.array(z.number().int().positive()).max(200).optional(),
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
const STATUS_RANK: Record<string, number> = { active: 0, idea: 1, paused: 2, done: 3, archived: 4 };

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
 * 项目和里程碑按末级任务统计完成度，上级任务用于组织工作。
 * 一次拉全量相关行后在内存里聚合。
 * 个人数据量下这比逐个项目发 count 查询快得多。
 */
async function aggregate(db: PrismaService, projectId?: number) {
  const where = projectId != null ? { projectId } : {};
  const [tasks, milestones] = await Promise.all([
    db.task.findMany({ where: { ...(projectId == null ? { projectId: { not: null } } : where), subTasks: { none: {} } }, select: { projectId: true, milestoneId: true, doneAt: true, stage: true } }),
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
    const [projects, ledger, agg, blocked, upcoming, completed] = await Promise.all([
      this.db.project.findMany({ orderBy: { createdAt: "desc" } }),
      this.db.ledgerEntry.groupBy({ by: ["projectId", "kind"], where: { projectId: { not: null } }, _sum: { cents: true } }),
      aggregate(this.db),
      this.db.$queryRaw<{ projectId: number; count: number }[]>`
        SELECT t.projectId, CAST(COUNT(*) AS INTEGER) AS count FROM Task t
        WHERE t.doneAt IS NULL AND t.projectId IS NOT NULL AND (
          EXISTS (SELECT 1 FROM TaskDependency d JOIN Task p ON p.id = d.beforeId
            WHERE d.afterId = t.id AND p.doneAt IS NULL)
          OR EXISTS (SELECT 1 FROM EntityLink l JOIN Task p ON p.id = l.sourceId
            WHERE l.relation = 'blocks' AND l.sourceType = 'task' AND l.targetType = 'task' AND l.targetId = t.id AND p.doneAt IS NULL)
        )
        GROUP BY t.projectId`,
      this.db.milestone.groupBy({
        by: ["projectId"], where: { doneAt: null, dueDay: { not: null } }, _min: { dueDay: true },
      }),
      this.db.task.groupBy({
        by: ["projectId"], where: { projectId: { not: null }, doneAt: { not: null } }, _max: { doneAt: true },
      }),
    ]);
    const today = localDay();
    const blockedByProject = new Map(blocked.map(row => [row.projectId, Number(row.count)]));
    const nextMilestone = new Map(upcoming.map(row => [row.projectId, row._min.dueDay]));
    const lastCompletion = new Map(completed.map(row => [row.projectId, row._max.doneAt]));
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
          attention: {
            blocked: blockedByProject.get(p.id) ?? 0,
            nextMilestone: nextMilestone.get(p.id) ?? null,
            idleDays: Math.max(0, dayDiff(localDay(lastCompletion.get(p.id) ?? p.createdAt), today)),
            lastCompletionDay: lastCompletion.get(p.id) ? localDay(lastCompletion.get(p.id)!) : null,
          },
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
  @Post(":id/next-task")
  async chooseNext(@Param("id",ParseIntPipe) id:number,@Body(new ZodPipe(NextTask)) dto:z.infer<typeof NextTask>){
    return this.db.$transaction(async tx=>{
      const where={...nextTaskLink,sourceId:id};
      const previous=await tx.entityLink.findFirst({where,orderBy:{id:"desc"}});
      if((previous?.targetId??null)!==dto.expected)throw new ConflictException("下一步已变动，请重新选择");
      if(dto.taskId!==null){
        const task=await tx.task.findFirst({where:{id:dto.taskId,projectId:id,doneAt:null},select:{id:true}});
        if(!task)throw new ConflictException("请选本项目的未完成任务");
      }
      await tx.entityLink.deleteMany({where});
      if(dto.taskId!==null)await tx.entityLink.create({data:{...where,targetId:dto.taskId}});
      return {nextTaskId:dto.taskId};
    });
  }

  @Get(":id/ledger")
  async ledger(@Param("id",ParseIntPipe) projectId:number,@Query("page") page="1"){
    if(!/^[1-9]\d{0,6}$/.test(page))throw new BadRequestException("页码无效");
    await this.requireProject(projectId);
    return this.db.$transaction(async tx=>{
      const where={projectId};
      const group=await tx.ledgerEntry.groupBy({by:["kind"],where,_count:{_all:true},_sum:{cents:true}});
      const total=group.reduce((n,row)=>n+row._count._all,0);
      const pageSize=60;
      const current=Math.min(Number(page),Math.max(1,Math.ceil(total/pageSize)));
      const items=await tx.ledgerEntry.findMany({where,orderBy:[{spentOn:"desc"},{id:"desc"}],
        skip:(current-1)*pageSize,take:pageSize});
      return {items,total,page:current,pageSize,
        incomeCents:group.find(row=>row.kind==="income")?._sum.cents??0,
        expenseCents:group.find(row=>row.kind==="expense")?._sum.cents??0};
    });
  }

  @Get(":id")
  async detail(@Param("id", ParseIntPipe) id: number,@Query("includeEntries") includeEntries?:string) {
    const project = await this.requireProject(id);
    const [tasks, entries, milestoneRows, agg, ledgerSums, cycles, nextStep] = await Promise.all([
      this.db.task.findMany({ where: { projectId: id }, orderBy: { createdAt: "desc" }, include: TASK_INCLUDE }),
      includeEntries==="0"?[]:this.db.ledgerEntry.findMany({ where: { projectId: id }, orderBy: { spentOn: "desc" }, take: 200 }),
      this.db.milestone.findMany({ where: { projectId: id } }),
      aggregate(this.db, id),
      // 收支用 SQL 聚合全量账单，不受上面列表 take 的截断影响
      this.db.ledgerEntry.groupBy({ by: ["kind"], where: { projectId: id }, _sum: { cents: true } }),
      this.db.cycle.findMany({ where: { projectId: id }, orderBy: { startDay: "asc" } }),
      this.db.entityLink.findFirst({where:{...nextTaskLink,sourceId:id},orderBy:{id:"desc"},select:{targetId:true}}),
    ]);
    const incomeCents = ledgerSums.find((g) => g.kind === "income")?._sum.cents ?? 0;
    const expenseCents = ledgerSums.find((g) => g.kind === "expense")?._sum.cents ?? 0;
    const taskIds = tasks.map(task => task.id);
    const [dependencyEdges, blockers, completion] = await Promise.all([
      taskEdges(this.db, taskIds), activeBlockers(this.db, taskIds),
      completionExceptions(this.db, tasks.filter(task => task.doneAt).map(task => task.id)),
    ]);
    const projectTasks = new Set(taskIds);
    const predecessors = new Map<number, number[]>();
    for (const { beforeId, afterId } of dependencyEdges) {
      if (!projectTasks.has(beforeId) || !projectTasks.has(afterId)) continue;
      const incoming = predecessors.get(afterId) ?? [];
      incoming.push(beforeId);
      predecessors.set(afterId, incoming);
    }
    return {
      nextTaskId:nextStep?.targetId??null,
      project: {
        ...project,
        ...projectAgg(agg.byProject.get(id)),
        incomeYuan: incomeCents / 100,
        expenseYuan: expenseCents / 100,
        profitYuan: (incomeCents - expenseCents) / 100,
      },
      milestones: sortMilestones(milestoneRows).map((m) => milestoneAgg(m, agg.byMilestone.get(m.id))),
      cycles: cycles.map(c => {
        const {opening,closing,corrections}=readCycleSnapshot(c.snapshot);
        return {...c,snapshot:closing,opening,corrections};
      }),
      tasks: tasks.map(task => ({
        ...shapeTask(task), predecessorIds: predecessors.get(task.id) ?? [],
        blockedBy: task.doneAt ? [] : blockers.get(task.id) ?? [],
        completedWithOpenChildren: completion.has(task.id),
      })),
      entries,
    };
  }

  @Post()
  create(@Body(new ZodPipe(CreateProject)) dto: z.infer<typeof CreateProject>) {
    return this.db.project.create({ data: dto });
  }

  @Patch(":id")
  async update(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(UpdateProject)) dto: z.infer<typeof UpdateProject>) {
    const { holdTaskIds, ...project } = dto;
    return this.db.$transaction(async tx => {
      const current = await tx.project.findUnique({ where: { id } });
      if (!current) throw new NotFoundException("项目不存在");
      if (holdTaskIds !== undefined && project.status !== "paused") throw new BadRequestException("仅暂停项目支持保留硬截止日");
      if (holdTaskIds !== undefined || (project.status !== undefined && project.status !== current.status)) {
        const ids = [...new Set(holdTaskIds ?? [])];
        const matching = await tx.task.count({ where: {
          id: { in: ids }, projectId: id, doneAt: null, dueDay: { not: null },
        } });
        if (matching !== ids.length) throw new ConflictException("待办或截止日已变化，请重新选择");
        await tx.entityLink.deleteMany({ where: { ...pausedDeadline, sourceId: id } });
        if (ids.length) await tx.entityLink.createMany({ data: ids.map(targetId => ({ ...pausedDeadline, sourceId: id, targetId })) });
      }
      return tx.project.update({ where: { id }, data: project });
    });
  }

  @Get(":id/pause-options")
  async pauseOptions(@Param("id", ParseIntPipe) id: number) {
    await this.requireProject(id);
    return this.db.task.findMany({
      where: { projectId: id, doneAt: null, dueDay: { not: null } },
      select: { id: true, title: true, dueDay: true },
      orderBy: [{ dueDay: "asc" }, { id: "asc" }],
    });
  }

  @Get(":id/removal-impact")
  async removalImpact(@Param("id", ParseIntPipe) id: number) {
    await this.requireProject(id);
    return projectRemovalImpact(this.db, id);
  }

  @Delete(":id")
  async remove(@Param("id", ParseIntPipe) id: number, @Query("expectedImpact") expectedImpact?: string) {
    await this.requireProject(id);
    return recycle(this.db, "project", id, { expectedImpact });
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
import { readCycleSnapshot } from "./cycle-snapshot";

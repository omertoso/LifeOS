import {recordDates} from "./date-changes";
import {changeSkill, skillIndex, skillInput} from "./learning-skills";
import {learningExport} from "./learning-export";
import {scheduleInput, scheduled, schedulePractice} from "./learning-schedule";
import {practice, practiceInput, recordPractice} from "./learning-practice";
import {citation, cite, sources} from "./learning-sources";
import {ask, learning, question} from "./learning";
import {recycle} from "../backup/recycle";
import { ConflictException, BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseIntPipe, Patch, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { translateDay, calendarRange, timeFields, validateSlot } from "../../common/calendar";
import { isRealDay, localDay } from "@lifeos/shared";
import { TASK_PRIORITIES } from "@lifeos/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";
import { TASK_INCLUDE, findTaskView, shapeTask as shape } from "./task-view";
import type { Prisma } from "@prisma/client";
import { assertCanComplete, completedAncestors, completionExceptions, reopenAncestors } from "./hierarchy-completion";
import { readCycleSnapshot } from "../projects/cycle-snapshot";
import { finishTransfer, projectTransfer } from "./project-transfer";
import { activeBlockers } from "./dependencies";
import { visiblePausedDeadlines } from "../projects/pause";
import { chosenParent, MAX_TASK_DEPTH as MAX_DEPTH, taskRemovalOptions } from "./removal-options";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式应为 YYYY-MM-DD").refine(isRealDay, "日期不存在");

const CreateTask = z.object({
  cycleId: z.number().int().positive().optional(),
  ...timeFields,
  title: z.string().trim().min(1, "标题不能为空").max(200),
  notes: z.string().max(2000).nullish(),
  priority: z.enum(TASK_PRIORITIES).default("normal"),
  tag: z.string().trim().max(20).nullish(),
  dueDay: Day.nullish(),
  projectId: z.number().int().positive().nullish(),
  milestoneId: z.number().int().positive().nullish(),
  parentId: z.number().int().positive().nullish(),
  stage: z.enum(["todo", "doing"]).default("todo"),
});

const SplitTask = z.object({ titles: z.array(z.string().trim().min(1).max(200)).min(1).max(50) });

const UpdateTask = z.object({
  transferExpected: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  moveRange:z.boolean().optional(),
  expectedUpdatedAt:z.string().datetime().optional(),
  ...timeFields,
  title: z.string().trim().min(1).max(200).optional(),
  notes: z.string().max(2000).nullish(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  tag: z.string().trim().max(20).nullish(),
  dueDay: Day.nullish(),
  projectId: z.number().int().positive().nullish(),
  milestoneId: z.number().int().positive().nullish(),
  parentId: z.number().int().positive().nullish(),
  stage: z.enum(["todo", "doing"]).optional(),
});

const Postpone=z.object({
  toDay:Day.optional(),
  expected:z.array(z.object({id:z.number().int().positive(),version:z.string().datetime()})).optional(),
});

const BulkUpdateTask = z.object({
  undoVersion: z.string().datetime().optional(),
  ids: z.array(z.number().int().positive()).min(1).max(200),
  stage: z.enum(["todo", "doing"]).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  done: z.boolean().optional(),
  keepCompletedParentIds: z.array(z.number().int().positive()).optional(),
}).refine((value) => value.stage !== undefined || value.priority !== undefined || value.done !== undefined, "至少选择一项批量修改");
const Transfer = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(200),
  projectId: z.number().int().positive().nullable(),
  unassignedOnly: z.boolean().optional(),
});
const ConfirmTransfer = Transfer.extend({ expected: z.string().regex(/^[a-f0-9]{64}$/) });

const PRIORITY_RANK: Record<string, number> = { high: 0, normal: 1, low: 2 };

/** 字符串优先级在 SQLite 里是字典序（normal < high），按业务秩排 */
function byPriority(a: { priority: string }, b: { priority: string }): number {
  return (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
}

@Controller("tasks")
export class TasksController {
  private creationQueue = Promise.resolve();

  constructor(private readonly db: PrismaService) {}

  private scheduleCreation<T>(write: () => Promise<T>): Promise<T> {
    // SQLite 只有一个写入者。把等待放在事务外，避免并发创建抢锁时触发 Prisma 超时。
    const operation = this.creationQueue.then(write);
    this.creationQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  @Get("learning/skills")
  learningSkills() {
    return this.db.$transaction(tx=>skillIndex(tx));
  }

  @Post("learning/:questionId/skills")
  assignSkill(@Param("questionId", ParseIntPipe) id:number,@Body(new ZodPipe(skillInput)) input:z.infer<typeof skillInput>) {
    return this.db.$transaction(tx=>changeSkill(tx,id,input));
  }

  @Get("learning/:questionId/export")
  exportLearning(@Param("questionId", ParseIntPipe) id:number) {
    return this.db.$transaction(tx=>learningExport(tx,id));
  }

  @Get("learning/:questionId/schedule")
  practiceTasks(@Param("questionId", ParseIntPipe) id:number) {
    return this.db.$transaction(tx=>scheduled(tx,id));
  }

  @Post("learning/:questionId/schedule")
  planPractice(@Param("questionId", ParseIntPipe) id:number,@Body(new ZodPipe(scheduleInput)) input:z.infer<typeof scheduleInput>) {
    return this.db.$transaction(tx=>schedulePractice(tx,id,input));
  }

  @Get("learning/:questionId/practice")
  practiceHistory(@Param("questionId", ParseIntPipe) id:number) {
    return this.db.$transaction(async tx => {
      const {rows,expected,resolved,goal,canResolve} = await practice(tx,id);
      return {rows,expected,resolved,goal,canResolve};
    });
  }

  @Post("learning/:questionId/practice")
  appendPractice(@Param("questionId", ParseIntPipe) id:number, @Body(new ZodPipe(practiceInput)) input:z.infer<typeof practiceInput>) {
    return this.db.$transaction(tx => recordPractice(tx,id,input));
  }

  @Get("learning/:questionId/sources")
  learningSources(@Param("questionId", ParseIntPipe) id:number, @Query("q") q?:string) {
    return this.db.$transaction(tx=>sources(tx,id,typeof q==="string"?q.trim().slice(0,120):""));
  }

  @Post("learning/:questionId/sources")
  citeSource(@Param("questionId", ParseIntPipe) id:number, @Body(new ZodPipe(citation)) input:z.infer<typeof citation>) {
    return this.db.$transaction(tx=>cite(tx,id,input));
  }

  @Get(":id/learning")
  questions(@Param("id", ParseIntPipe) id:number) {
    return this.db.$transaction(tx => learning(tx,id));
  }

  @Post(":id/learning")
  addQuestion(@Param("id", ParseIntPipe) id:number, @Body(new ZodPipe(question)) input:z.infer<typeof question>) {
    return this.db.$transaction(tx => ask(tx,id,input));
  }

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
    @Query("order") order?: string,
    @Query("page") page?: string,
    @Query("roots") roots?: string,
  ) {
    const paused = view === "today" ? await visiblePausedDeadlines(this.db) : [];
    const where = {
      ...(view === "today" ? {doneAt:null, dueDay:localDay(), OR:[{projectId:null},{project:{status:{in:["active","idea"]}}},{id:{in:paused}}]} : {}),
      ...(view === "open" ? { doneAt: null } : {}),
      ...(view === "done" ? { NOT: { doneAt: null } } : {}),
      ...(tag ? { tag } : {}),
      ...(projectId === "none" ? { projectId: null } : projectId ? { projectId: Number(projectId) } : {}),
      ...(milestoneId ? { milestoneId: Number(milestoneId) } : {}),
      ...(roots === "1" ? { parentId: null } : {}),
    };
    // 先排序再截取，保证最早创建的工作项也能被找到。
    const direction = order?.endsWith("Asc") ? "asc" : "desc";
    const explicit = order === "dueAsc" || order === "dueDesc" || order === "createdAsc"
      || order === "createdDesc" || order === "updatedAsc" || order === "updatedDesc";
    const orderBy: Prisma.TaskOrderByWithRelationInput[] = !explicit ? [{ createdAt: "desc" }, { id: "desc" }]
        : order.startsWith("due") ? [{ dueDay: { sort: direction, nulls: "last" } }, { createdAt: "desc" }, { id: "desc" }]
        : order.startsWith("updated") ? [{ updatedAt: direction }, { id: direction }]
        : [{ createdAt: direction }, { id: direction }];
    if (page !== undefined) {
      if (!/^[1-9]\d{0,6}$/.test(page)) throw new BadRequestException("页码无效");
      const pageSize = 100;
      return this.db.$transaction(async tx => {
        const total = await tx.task.count({ where });
        const current = Math.min(Number(page), Math.max(1, Math.ceil(total / pageSize)));
        let skip = (current - 1) * pageSize;
        const items: ReturnType<typeof shape>[] = [];
        const read = async (filter: Prisma.TaskWhereInput, size: number) => {
          const rows = await tx.task.findMany({where:filter,orderBy,skip,take:size,include:TASK_INCLUDE});
          items.push(...rows.map(shape));
        };
        if (explicit) {
          await read(where,pageSize);
        } else {
          // Preserve the default ordering across pages, including priorities from older imports.
          for (const done of [false,true]) {
            const status: Prisma.TaskWhereInput = {AND:[where,{doneAt:done?{not:null}:null}]};
            const counts = await tx.task.groupBy({by:["priority"],where:status,_count:{_all:true}});
            for (const priority of ["high","normal","low",null]) {
              const group = counts.filter(row => priority === null
                ? !(row.priority in PRIORITY_RANK) : row.priority === priority);
              const size = group.reduce((sum,row)=>sum+row._count._all,0);
              if (skip >= size) { skip -= size; continue; }
              await read({AND:[status,{priority:{in:group.map(row=>row.priority)}}]},pageSize-items.length);
              skip = 0;
              if (items.length === pageSize) break;
            }
            if (items.length === pageSize) break;
          }
        }
        const [blocked, exceptions] = await Promise.all([
          activeBlockers(tx, items.filter(task => !task.doneAt).map(task => task.id)),
          completionExceptions(tx, items.filter(task => task.doneAt).map(task => task.id)),
        ]);
        return {items: items.map(task => ({ ...task, blockedBy: blocked.get(task.id) ?? [],
          completedWithOpenChildren: exceptions.has(task.id) })),total,page:current,pageSize};
      });
    }
    const rows = await this.db.task.findMany({
      where,
      orderBy: explicit ? orderBy : [{doneAt:"asc"},...orderBy],
      include: TASK_INCLUDE,
      take: view === "today" ? undefined : 1000,
    });
    const ordered = explicit ? rows : rows.sort((a, b) => {
      const doneDiff = Number(Boolean(a.doneAt)) - Number(Boolean(b.doneAt));
      return doneDiff || byPriority(a, b) || b.createdAt.getTime() - a.createdAt.getTime();
    });
    const [blocked, exceptions] = await Promise.all([
      activeBlockers(this.db, ordered.filter(task => !task.doneAt).map(task => task.id)),
      completionExceptions(this.db, ordered.filter(task => task.doneAt).map(task => task.id)),
    ]);
    return ordered.map(task => ({ ...shape(task), blockedBy: blocked.get(task.id) ?? [],
      completedWithOpenChildren: exceptions.has(task.id) }));
  }

  @Post(":id/split")
  async split(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(SplitTask)) dto: z.infer<typeof SplitTask>) {
    return this.scheduleCreation(() => this.db.$transaction(async tx => {
      const placement = await this.resolvePlacement({ parentId: id }, undefined, tx);
      const parent = await tx.task.findUniqueOrThrow({ where: { id } });
      const siblings = await tx.task.findMany({ where: { parentId: id }, select: { title: true } });
      const titles = new Set(siblings.map(task => task.title.toLocaleLowerCase()));
      for (const title of dto.titles) {
        const key = title.toLocaleLowerCase();
        if (titles.has(key)) throw new BadRequestException("子任务标题重复：" + title);
        titles.add(key);
      }
      const result = await tx.task.createMany({ data: dto.titles.map(title => ({ ...placement, title, cycleId: parent.cycleId })) });
      await reopenAncestors(tx,[parent.id]);
      await tx.task.updateMany({where:{id:parent.id,doneAt:{not:null}},data:{doneAt:null}});
      return result;
    }));
  }

  @Post()
  async create(@Body(new ZodPipe(CreateTask)) dto: z.infer<typeof CreateTask>) {
    validateSlot(dto.dueDay, dto);
    return this.scheduleCreation(() => this.createTask(dto));
  }

  private async createTask(dto: z.infer<typeof CreateTask>) {
    const fields = {
      title: dto.title,
      notes: dto.notes,
      priority: dto.priority,
      tag: dto.tag,
      dueDay: dto.dueDay,
      startMinute: dto.startMinute,
      endMinute: dto.endMinute,
      stage: dto.stage,
    };
    // 未归属任务只需一条 INSERT。避免大量快速收集请求争抢 SQLite 写事务。
    if (dto.parentId == null && dto.projectId == null && dto.milestoneId == null && dto.cycleId == null) {
      const row = await this.db.task.create({ data: fields });
      return shape({ ...row, project: null, milestone: null, parent: null, subTasks: [] });
    }
    const created = await this.db.$transaction(async tx => {
      const placement = await this.resolvePlacement(dto, undefined, tx);
      const cycleId = dto.cycleId ?? (placement.parentId
        ? (await tx.task.findUniqueOrThrow({ where: { id: placement.parentId } })).cycleId : null);
      if (cycleId && (!placement.projectId || !await tx.cycle.findFirst({
        where: { id: cycleId, projectId: placement.projectId, closedAt: null },
      }))) throw new BadRequestException("迭代与项目不匹配或已结束");
      const row = await tx.task.create({
        data: { ...fields, ...placement, cycleId },
        include: TASK_INCLUDE,
      });
      if (row.parentId !== null) await reopenAncestors(tx,[row.id]);
      return row;
    });
    return shape(created);
  }

  @Get("calendar")
  async calendar(
    @Query("month") month?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("taskDisplay") taskDisplay?: string,
  ) {
    const bounds = calendarRange(month, from, to);
    const today = localDay();
    const [tasks, overdueOpen] = await Promise.all([
      this.db.task.findMany({
        where: taskDisplay === "range"
          ? {
            dueDay: { gte: bounds.start },
            OR: [
              { startDay: { lte: bounds.end } },
              { startDay: null, dueDay: { lte: bounds.end } },
            ],
          }
          : { dueDay: { gte: bounds.start, lte: bounds.end } },
        orderBy: [{ dueDay: "asc" }, { startMinute: "asc" }, { createdAt: "desc" }],
        include: { project: { select: { id: true, name: true } } },
      }),
      this.db.task.findMany({
        where: { dueDay: { lt: today }, doneAt: null },
        orderBy: { dueDay: "asc" },
        select: { id: true, title: true, dueDay: true,updatedAt:true },
      }),
    ]);
    return { month: bounds.start.slice(0, 7), today, bounds, tasks, overdueOpen };
  }

  /** 逾期任务一键顺延到指定日（默认今天），只动未完成的 */
  @Post("postpone-overdue")
  async postponeOverdue(@Body(new ZodPipe(Postpone)) dto: z.infer<typeof Postpone>) {
    const toDay = dto.toDay ?? localDay();
    const today=localDay();
    if(toDay<today)throw new BadRequestException("顺延日期不能早于今天");
    return this.db.$transaction(async tx=>{
      const overdue=await tx.task.findMany({where:{doneAt:null,dueDay:{lt:today}},select:{id:true,startDay:true,dueDay:true,updatedAt:true}});
      if(dto.expected){
        const versions=new Map(dto.expected.map(t=>[t.id,t.version]));
        if(versions.size!==overdue.length || overdue.some(t=>versions.get(t.id)!==t.updatedAt.toISOString()))
          throw new ConflictException("逾期任务已变化，请重新核对后顺延");
      }
      const single=overdue.filter(t=>!t.startDay).map(t=>t.id);
      if(single.length)await tx.task.updateMany({where:{id:{in:single}},data:{dueDay:toDay}});
      for(const task of overdue)if(task.startDay&&task.dueDay)
        await tx.task.update({where:{id:task.id},data:{dueDay:toDay,startDay:translateDay(task.startDay,task.dueDay,toDay)}});
      await recordDates(tx,overdue.map(t=>({id:t.id,dueDay:t.dueDay,next:toDay})));
      return {moved:overdue.length,toDay};
    },{timeout:30000});
  }

  /** 项目/任务列表批量推进：限制数量，防止误选整库数据。 */
  @Post("bulk-update")
  async bulkUpdate(@Body(new ZodPipe(BulkUpdateTask)) dto: z.infer<typeof BulkUpdateTask>) {
    const ids = [...new Set(dto.ids)];
    if(dto.undoVersion && (ids.length!==1 || dto.done!==false || dto.priority || dto.stage))
      throw new BadRequestException("撤销仅支持单个任务完成状态");
    const data = {
      ...(dto.stage ? { stage: dto.stage } : {}),
      ...(dto.priority ? { priority: dto.priority } : {}),
    };
    const where = { id: { in: ids } };
    if (dto.done === undefined) {
      const result = await this.db.task.updateMany({ where, data });
      return { updated: result.count };
    }
    // 同一完成请求重试时保留第一次的时间。阶段与完成态在同一事务提交。
    return this.db.$transaction(async tx => {
      const single = ids.length===1 && (dto.done || dto.undoVersion) ? await tx.task.findUnique({
        where:{id:ids[0]!},select:{doneAt:true,updatedAt:true}
      }) : null;
      if(dto.undoVersion && (!single?.doneAt || single.updatedAt.toISOString()!==dto.undoVersion || (await completedAncestors(tx,ids)).length))
        throw new ConflictException("任务或上级状态已变化，请刷新后再处理");
      if (dto.done) await assertCanComplete(tx,ids);
      if (dto.keepCompletedParentIds !== undefined) {
        const parents = await completedAncestors(tx, ids);
        const expected = new Set(dto.keepCompletedParentIds);
        if (dto.done || parents.length !== expected.size || parents.some(parent => !expected.has(parent.id))) {
          throw new ConflictException("父任务状态已变化，请重新核对");
        }
      }
      const updated = Object.keys(data).length
        ? (await tx.task.updateMany({ where, data })).count
        : await tx.task.count({ where });
      await tx.task.updateMany({
        where: { ...where, doneAt: dto.done ? null : { not: null } },
        data: { doneAt: dto.done ? new Date() : null },
      });
      const reopened = dto.done || dto.keepCompletedParentIds !== undefined ? 0 : await reopenAncestors(tx,ids);
      const undoVersion=single && !single.doneAt && dto.done && !dto.stage && !dto.priority
        ? (await tx.task.findUniqueOrThrow({where:{id:ids[0]!},select:{updatedAt:true}})).updatedAt.toISOString()
        : undefined;
      return { updated, reopened, undoVersion };
    });
  }

  @Get(":id/reopen-impact")
  reopenImpact(@Param("id", ParseIntPipe) id: number) {
    return completedAncestors(this.db, [id]);
  }

  @Post("project-transfer/preview")
  transferPreview(@Body(new ZodPipe(Transfer)) input: z.infer<typeof Transfer>) {
    return this.db.$transaction(async tx => (await projectTransfer(tx, input.ids, input.projectId, {
      rootOnly: true, unassignedOnly: input.unassignedOnly,
    })).preview);
  }

  @Get("unassigned-count")
  async unassignedCount() {
    return { total: await this.db.task.count({ where: { projectId: null, parentId: null, doneAt: null } }) };
  }

  @Post("project-transfer")
  transfer(@Body(new ZodPipe(ConfirmTransfer)) input: z.infer<typeof ConfirmTransfer>) {
    return this.db.$transaction(async tx => {
      const impact = await projectTransfer(tx, input.ids, input.projectId, { rootOnly: true, unassignedOnly: input.unassignedOnly });
      if (impact.expected !== input.expected) throw new ConflictException("任务或依赖已变化，请重新核对移动范围");
      await tx.task.updateMany({
        where: { id: { in: impact.ids } }, data: { projectId: input.projectId, milestoneId: null, cycleId: null },
      });
      await finishTransfer(tx, impact);
      return { moved: impact.ids.length };
    });
  }

  @Post(":id/project-transfer-preview")
  async singleTransferPreview(
    @Param("id", ParseIntPipe) id: number,
    @Body(new ZodPipe(UpdateTask)) input: z.infer<typeof UpdateTask>,
  ) {
    return this.db.$transaction(async tx => {
      const current = await tx.task.findUniqueOrThrow({ where: { id } });
      const placement = await this.resolvePlacement({
        projectId: input.projectId !== undefined ? input.projectId : current.projectId,
        milestoneId: input.milestoneId !== undefined ? input.milestoneId : input.projectId !== undefined ? null : current.milestoneId,
        parentId: input.parentId !== undefined ? input.parentId : current.parentId,
      }, id, tx);
      return (await projectTransfer(tx, [id], placement.projectId)).preview;
    });
  }

  @Patch(":id")
  async update(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(UpdateTask)) dto: z.infer<typeof UpdateTask>) {
    const current = await this.db.task.findUnique({ where: { id } });
    if (!current) throw new NotFoundException("任务不存在");

    const { projectId, milestoneId, parentId, moveRange, expectedUpdatedAt, transferExpected, ...fields } = dto;
    if(expectedUpdatedAt && current.updatedAt.toISOString()!==expectedUpdatedAt)throw new ConflictException("任务已被修改，请刷新后重试");
    if(moveRange && !fields.dueDay)throw new BadRequestException("平移需要目标日期");
    const startDay=current.startDay && current.dueDay && fields.dueDay && moveRange
      ? translateDay(current.startDay,current.dueDay,fields.dueDay) : current.startDay;
    if(startDay && fields.dueDay && fields.dueDay<startDay)
      throw new BadRequestException("截止日早于开始日，请在时间线调整整个区间");

    // 仅改期时保留时段，撤销日期时一并移除时段。
    if (fields.dueDay === null && fields.startMinute == null && fields.endMinute == null) {
      fields.startMinute = fields.endMinute = null;
    }
    const next = { ...current, ...fields };
    validateSlot(next.dueDay, next);

    // 归属是否变化：三项里任何一项被显式传入就重新解析
    const placementChanged = projectId !== undefined || milestoneId !== undefined || parentId !== undefined;
    const updated = await this.db.$transaction(async tx=>{
      const placement = placementChanged ? await this.resolvePlacement(
        {
          projectId: projectId !== undefined ? projectId : current.projectId,
          // 换了项目却没说里程碑怎么处理 → 自动摘掉原来那个（它不属于新项目）
          milestoneId: milestoneId !== undefined ? milestoneId : projectId !== undefined ? null : current.milestoneId,
          parentId: parentId !== undefined ? parentId : current.parentId,
        },
        id, tx,
      ) : null;
      const changingProject = placement !== null && placement.projectId !== current.projectId;
      const changingMilestone = placement !== null && placement.milestoneId !== current.milestoneId;
      const impact = placement && (changingProject || changingMilestone) ? await projectTransfer(tx, [id], placement.projectId) : undefined;
      if (impact && ((transferExpected && transferExpected !== impact.expected) || (!transferExpected && impact.preview.broken.length))) {
        throw new ConflictException("移动会影响前后置关联，请重新核对后确认");
      }
      const saved = await tx.task.update({
        where: { id, updatedAt: current.updatedAt },
        data: {
          ...fields, ...(placement ?? {}),
          ...(changingProject ? { cycleId: null } : {}),
          ...(fields.dueDay !== undefined ? {startDay:fields.dueDay?startDay:null}:{}),
        },
        include: TASK_INCLUDE,
      });

      if (placement && impact) {
        await tx.task.updateMany({
          where: { id: { in: impact.family.filter(childId => childId !== id) } },
          data: { projectId: placement.projectId, milestoneId: placement.milestoneId, ...(changingProject ? { cycleId: null } : {}) },
        });
        await finishTransfer(tx, impact);
      }
      if (!current.doneAt) await recordDates(tx,[{id,dueDay:current.dueDay,next:saved.dueDay}]);
      if (!saved.doneAt && saved.parentId !== null && saved.parentId !== current.parentId) await reopenAncestors(tx,[id]);
      return saved;
    });

    return shape(updated);
  }

  /** 勾选完成 / 撤回重开 */
  @Post(":id/toggle")
  async toggle(@Param("id", ParseIntPipe) id: number) {
    return this.db.$transaction(async tx => {
      const task = await tx.task.findUniqueOrThrow({ where: { id } });
      if (!task.doneAt) await assertCanComplete(tx,[id]);
      const updated = await tx.task.update({
        where: { id },
        data: { doneAt: task.doneAt ? null : new Date() },
      });
      if (!updated.doneAt) await reopenAncestors(tx,[id]);
      return { id: updated.id, doneAt: updated.doneAt };
    });
  }

  @Get(":id/removal-impact")
  removalImpact(@Param("id", ParseIntPipe) id: number) {
    return this.db.$transaction(tx => taskRemovalOptions(tx, id));
  }

  @Delete(":id")
  async remove(@Param("id", ParseIntPipe) id: number,
    @Query("expected") expected?: string, @Query("parent") parent?: string) {
    return recycle(this.db, "task", id, expected ? { reparent: { expected, parentId: chosenParent(parent) } } : undefined);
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

  /** 单条任务（编辑时取最新值）。静态路径 calendar / tags / postpone-overdue 都排在它前面，不会被当成 id */
  @Get(":id/cycle-history")
  async cycleHistory(@Param("id", ParseIntPipe) id: number) {
    const task = await this.db.task.findUnique({where:{id},select:{createdAt:true,projectId:true,title:true,dueDay:true}});
    if (!task) throw new NotFoundException("任务不存在");
    const cycles = await this.db.cycle.findMany({
      where:{closedAt:{not:null},snapshot:{not:null}},
      select:{id:true,name:true,closedAt:true,startDay:true,endDay:true,snapshot:true,project:{select:{id:true,name:true}}},
      orderBy:[{startDay:"desc"},{id:"desc"}],
    });
    return cycles.flatMap(({snapshot,...cycle}) => {
      const rows = readCycleSnapshot(snapshot).closing as {id:number;createdAt?:string;title?:string;dueDay?:string|null}[] | null;
      // A matching number alone can refer to a different task after a partial restore.
      const entry = rows?.find(row => row?.id===id && row.createdAt===task.createdAt.toISOString());
      if (entry) return [{ ...cycle, entry, match: "confirmed" }];
      const candidate = cycle.project.id === task.projectId && cycle.closedAt && task.createdAt <= cycle.closedAt
        ? rows?.find(row => row?.id === id && !row.createdAt && row.title === task.title &&
          row.dueDay !== undefined && row.dueDay === task.dueDay)
        : undefined;
      return candidate ? [{ ...cycle, entry: candidate, match: "legacy" }] : [];
    });
  }

  @Get(":id")
  async one(@Param("id", ParseIntPipe) id: number) {
    const row = await findTaskView(this.db, id);
    if (!row) throw new NotFoundException("任务不存在");
    return row;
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
    db: Prisma.TransactionClient = this.db,
  ): Promise<{ projectId: number | null; milestoneId: number | null; parentId: number | null }> {
    if (input.parentId != null) {
      const parent = await db.task.findUnique({
        where: { id: input.parentId },
        select: { id: true, projectId: true, milestoneId: true, parentId: true },
      });
      if (!parent) throw new NotFoundException("上级任务不存在");

      if (existingId == null) {
        let depth = 2;
        let cursor = parent.parentId;
        while (cursor != null) {
          if (++depth > MAX_DEPTH) throw new BadRequestException(`任务层级最多 ${MAX_DEPTH} 层`);
          const ancestor = await db.task.findUniqueOrThrow({ where: { id: cursor }, select: { parentId: true } });
          cursor = ancestor.parentId;
        }
      } else {
        const all = await db.task.findMany({ select: { id: true, parentId: true } });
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
      const milestone = await db.milestone.findUnique({ where: { id: input.milestoneId } });
      if (!milestone) throw new NotFoundException("里程碑不存在");
      if (input.projectId != null && input.projectId !== milestone.projectId) {
        throw new BadRequestException("这个里程碑不属于所选项目");
      }
      return { parentId: null, projectId: milestone.projectId, milestoneId: milestone.id };
    }

    return { parentId: null, projectId: input.projectId ?? null, milestoneId: null };
  }

}

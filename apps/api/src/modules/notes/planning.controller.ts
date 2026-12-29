import { ask } from "../tasks/learning";
import { insights } from "./insights";
import {recordDates} from "../tasks/date-changes";
import { activeBlockers } from "../tasks/dependencies";
import type { Prisma } from "@prisma/client";
import { isOutcome } from "../goals/outcomes";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Query,
} from "@nestjs/common";
import { isRealDay } from "@lifeos/shared";
import { z } from "zod";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";
import { focusHeader } from "./metadata";

const id = z.number().int().positive();
const day = z
  .string()
  .regex(/^\d{4}-\d\d-\d\d$/)
  .refine(isRealDay);
const moves = z.object({
  items: z
    .array(z.object({ id, version: z.string().datetime(), dueDay: day.nullable(), startDay: day.nullable() }))
    .min(1)
    .max(200),
});
const clone = z.object({ expectedCreatedAt:z.string().datetime().optional(),cycleStart: day.optional(), name: z.string().trim().min(1).max(120) });
const rule = z.object({
  id,
  createdAt: z.string().datetime(),
  source: z.enum(["tasks", "reading"]),
  planId: id.optional(),
  since: day,
  expected: z.number().nonnegative(),
});

@Controller("planning")
export class PlanningController {
  constructor(private readonly db: PrismaService) {}
  @Post("opportunities/:id/start")
  startOpportunity(@Param("id", ParseIntPipe) sourceId: number, @Query("mode") mode?: string) {
    return this.db.$transaction(async tx => {
      const source = await tx.note.findUnique({where:{id:sourceId}});
      const tags=source?.tags?.split(",")??[];
      if(!source||!tags.includes("工作台/机会"))throw new NotFoundException("找不到机会");
      const existing=await tx.entityLink.findFirst({where:{sourceId,sourceType:"note",targetType:"project",relation:"related"}});
      if(existing)throw new ConflictException("已关联项目，请刷新");
      const goalId=Number(tags.find(t=>t.startsWith("目标="))?.slice(3));
      if(goalId && !await tx.goal.findUnique({where:{id:goalId}}))throw new ConflictException("目标已不存在");
      const project=await tx.project.create({data:{name:source.title.slice(0,120)}});
      await tx.entityLink.create({data:{sourceType:"note",sourceId,targetType:"project",targetId:project.id}});
      if(goalId)await tx.entityLink.create({data:{sourceType:"goal",sourceId:goalId,targetType:"project",targetId:project.id}});
      if(mode==="learn"){
        const task=await tx.task.create({data:{title:"验证 · "+project.name,projectId:project.id}});
        const question=await ask(tx,task.id,{taskTitle:task.title,projectId:project.id,goal:null,text:source.title});
        return {...project,questionId:question.id};
      }
      return project;
    });
  }
  @Get("insights")
  overview() {
    return this.db.$transaction(insights);
  }
  @Get("day")
  async agenda(@Query("day") raw: string) {
    const date = day.safeParse(raw);
    if (!date.success) throw new BadRequestException("日期无效");
    const d = date.data;
    const [tasks, events] = await Promise.all([
      this.db.task.findMany({
        where: { doneAt: null, OR: [{ projectId: null }, { project: { status: { in: ["active", "idea"] } } }] },
        select: {
          id: true,
          title: true,
          priority: true,
          stage: true,
          projectId: true,
          project: { select: { name: true } },
          startDay: true,
          dueDay: true,
          startMinute: true,
          endMinute: true,
          updatedAt: true,
        },
        orderBy: [{ dueDay: "asc" }, { id: "asc" }],
      }),
      this.db.calendarEvent.findMany({
        where: { startDay: { lte: d }, OR: [{ endDay: { gte: d } }, { startDay: d }] },
        select: { id: true, title: true, startDay: true, endDay: true, startMinute: true, endMinute: true },
      }),
    ]);
    const blockers = await activeBlockers(this.db, tasks.map(task => task.id));
    return { tasks: tasks.map(task => ({ ...task, blocked: blockers.get(task.id)?.length ?? 0 })), events };
  }
  @Post("move")
  move(@Body(new ZodPipe(moves)) dto: z.infer<typeof moves>) {
    return this.db.$transaction(
      async (tx) => {
        const undo = [];
        for (const item of dto.items) {
          const t = await tx.task.findUnique({ where: { id: item.id } });
          if (!t || t.doneAt || t.updatedAt.toISOString() !== item.version)
            throw new ConflictException("任务已变动，未修改此批次");
          if (
            (!item.dueDay && (t.startMinute != null || item.startDay)) ||
            (item.startDay && item.dueDay && item.startDay > item.dueDay)
          )
            throw new BadRequestException("排期区间无效");
          const next = await tx.task.update({
            where: { id: item.id },
            data: { dueDay: item.dueDay, startDay: item.startDay },
          });
          undo.push({ id: t.id, dueDay: t.dueDay, startDay: t.startDay, version: next.updatedAt.toISOString() });
        }
        await recordDates(tx,undo.map((t,i)=>({id:t.id,dueDay:t.dueDay,next:dto.items[i]!.dueDay})));
        return { items: undo };
      },
      { timeout: 15000 },
    );
  }
  @Get("goals")
  async contributions() {
    const edges = await this.db.entityLink.findMany({
      where: {
        OR: [
          { sourceType: "goal", targetType: "project" },
          { sourceType: "project", targetType: "goal" },
        ],
      },
    });
    return edges.map((e) => ({
      goal: e.sourceType === "goal" ? e.sourceId : e.targetId,
      project: e.sourceType === "project" ? e.sourceId : e.targetId,
    }));
  }
  @Get("goals/:id/tasks")
  evidence(@Param("id", ParseIntPipe) goalId: number, @Query("since", new ZodPipe(day)) since: string) {
    return this.db.$transaction(async (tx) => {
      const goal = await tx.goal.findUnique({ where: { id: goalId } });
      if (!goal) throw new NotFoundException("目标不存在");
      if (goal.baseline != null || await isOutcome(tx, goalId)) throw new ConflictException("此目标不能用完成任务数推进");
      return tx.task.findMany({
        where: await countedTasks(tx, goalId, countWindow(since, goal.deadline)),
        select: { id: true, title: true, doneAt: true, project: { select: { name: true } } },
        orderBy: [{ doneAt: "desc" }, { id: "desc" }],
      });
    });
  }
  @Post("sync")
  sync(@Body(new ZodPipe(rule)) input: z.infer<typeof rule>) {
    return this.db.$transaction(async (tx) => {
      if(await isOutcome(tx,input.id))throw new ConflictException("此目标需凭证据确认");
      const g = await tx.goal.findUnique({ where: { id: input.id } });
      if (
        !g ||
        g.createdAt.toISOString() !== input.createdAt ||
        g.stage === "archived" || g.baseline != null ||
        g.progressValue !== input.expected
      )
        throw new ConflictException("目标已变更，自动更新暂停");
      const window = countWindow(input.since, g.deadline);
      let value: number;
      if (input.source === "reading") {
        if (input.planId && !(await tx.readingPlan.findUnique({ where: { id: input.planId } })))
          throw new ConflictException("订阅源已移除");
        value = await tx.readingArticle.count({
          where: { readAt: window, OR:[
            {planId:input.planId??{not:null}}, {receipts:{some:input.planId?{planId:input.planId}:{}}},
          ] },
        });
      } else {
        value = await tx.task.count({ where: await countedTasks(tx, g.id, window) });
      }
      if (value === g.progressValue) return { value, changed: false };
      const done = value >= g.targetValue;
      await tx.goal.update({
        where: { id: g.id },
        data: {
          progressValue: value,
          stage: done ? "done" : "active",
          doneAt: done ? (g.doneAt ?? new Date()) : null,
        },
      });
      await tx.goalProgress.create({
        data: { goalId: g.id, valueAfter: value, delta: value - g.progressValue, source: input.source },
      });
      return { value, changed: true };
    });
  }
  @Get("projects/:id/time")
  async time(@Param("id", ParseIntPipe) projectId: number) {
    const ids = (await this.db.task.findMany({ where: { projectId }, select: { id: true } })).map((t) => t.id);
    const links = await this.db.entityLink.findMany({
      where: {
        OR: [
          { sourceType: "note", targetType: "task", targetId: { in: ids } },
          { targetType: "note", sourceType: "task", sourceId: { in: ids } },
        ],
      },
    });
    const mapping = new Map(
      links.map((l) => (l.sourceType === "note" ? [l.sourceId, l.targetId] : [l.targetId, l.sourceId])),
    );
    const records = await this.db.note.findMany({
      where: { id: { in: [...mapping.keys()] }, tags: { contains: "专注记录" } },
      select: { id: true, body: true, tags: true },
    });
    const totals: Record<number, number> = {};
    for (const r of records) {
      if (!r.tags?.split(/[,，]/).some((t) => t.trim() === "专注记录")) continue;
      const key = mapping.get(r.id)!;
      totals[key] = (totals[key] ?? 0) + (focusHeader(r.body)?.seconds ?? 0);
    }
    return totals;
  }
  @Post("projects/:id/clone")
  duplicate(@Param("id", ParseIntPipe) projectId: number, @Body(new ZodPipe(clone)) dto: z.infer<typeof clone>) {
    return this.db.$transaction(
      async (tx) => {
        const source = await tx.project.findUnique({
          where: { id: projectId },
          include: { milestones: true, tasks: true, cycles: {orderBy:{startDay:"asc"}} },
        });
        if (!source) throw new NotFoundException("原项目不存在");
        if(dto.expectedCreatedAt && source.createdAt.toISOString()!==dto.expectedCreatedAt)
          throw new ConflictException("模板来源已变化，请重新选择");
        const target = await tx.project.create({ data: { name: dto.name, note: source.note } });
        const cycleIds = new Map<number,number>();
        if(dto.cycleStart && source.cycles.length){
          const origin=Date.parse(source.cycles[0]!.startDay);
          const offset=Date.parse(dto.cycleStart)-origin;
          const shift=(date:string)=>new Date(Date.parse(date)+offset).toISOString().slice(0,10);
          for(const cycle of source.cycles){
            const startDay=shift(cycle.startDay), endDay=shift(cycle.endDay);
            if(!isRealDay(startDay)||!isRealDay(endDay))throw new BadRequestException("迭代日期超出范围");
            const created=await tx.cycle.create({data:{projectId:target.id,name:cycle.name,goal:cycle.goal,startDay,endDay}});
            cycleIds.set(cycle.id,created.id);
          }
        }
        const ms = new Map<number, number>(),
          tasks = new Map<number, number>();
        for (const m of source.milestones)
          ms.set(
            m.id,
            (
              await tx.milestone.create({
                data: { projectId: target.id, title: m.title, note: m.note, sortOrder: m.sortOrder },
              })
            ).id,
          );
        for (const m of source.milestones)
          if (m.predecessorId && ms.has(m.predecessorId))
            await tx.milestone.update({
              where: { id: ms.get(m.id) },
              data: { predecessorId: ms.get(m.predecessorId) },
            });
        for (const t of source.tasks)
          tasks.set(
            t.id,
            (
              await tx.task.create({
                data: {
                  title: t.title,
                  cycleId: t.cycleId ? cycleIds.get(t.cycleId) : null,
                  projectId: target.id,
                  priority: t.priority,
                  notes: t.notes,
                  tag: t.tag,
                  milestoneId: t.milestoneId ? ms.get(t.milestoneId) : null,
                },
              })
            ).id,
          );
        for (const t of source.tasks)
          if (t.parentId && tasks.has(t.parentId))
            await tx.task.update({ where: { id: tasks.get(t.id) }, data: { parentId: tasks.get(t.parentId) } });
        const deps = await tx.taskDependency.findMany({
          where: { beforeId: { in: [...tasks.keys()] }, afterId: { in: [...tasks.keys()] } },
        });
        for (const edge of deps)
          await tx.taskDependency.create({
            data: { beforeId: tasks.get(edge.beforeId)!, afterId: tasks.get(edge.afterId)! },
          });
        return target;
      },
      { timeout: 20000 },
    );
  }
}

function countWindow(since: string, deadline: string | null) {
  if (deadline && since > deadline) throw new BadRequestException("开始日期晚于截止日期");
  return {
    gte: new Date(since + "T00:00:00"),
    lte: deadline ? new Date(deadline + "T23:59:59.999") : new Date(),
  };
}

async function countedTasks(tx: Prisma.TransactionClient, goalId: number, doneAt: ReturnType<typeof countWindow>) {
  const edges = await tx.entityLink.findMany({
    where: {
      OR: [
        { sourceType: "goal", sourceId: goalId, targetType: "project" },
        { targetType: "goal", targetId: goalId, sourceType: "project" },
      ],
    },
    select: { sourceType: true, sourceId: true, targetId: true },
  });
  if (!edges.length) throw new ConflictException("请先关联项目");
  const ids = edges.map(e => e.sourceType === "goal" ? e.targetId : e.sourceId);
  return { projectId: { in: ids }, doneAt, subTasks: { none: {} } };
}

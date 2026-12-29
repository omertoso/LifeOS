import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, ParseIntPipe, Post } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { dayDiff, isRealDay, localDay } from "@lifeos/shared";
import { z } from "zod";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";
import { readCycleSnapshot } from "./cycle-snapshot";

const day = z.string().refine(isRealDay, "日期无效");
const create = z.object({
  name: z.string().trim().min(1).max(80),
  goal: z.string().trim().max(300).default(""),
  startDay: day,
  endDay: day,
}).refine(v => v.startDay <= v.endDay, "结束日期不能早于开始日期");
const assign = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(200),
  cycleId: z.number().int().positive().nullable(),
});
const finish = z.object({
  rollover: z.boolean(),
  expected: z.string().length(64).optional(),
  restart: z.enum(["today", "cadence"]).default("today"),
  destinations: z.array(z.object({
    taskId: z.number().int().positive(),
    target: z.union([z.number().int().positive(), z.literal("next"), z.null()]),
    reason: z.string().trim().max(250).optional(),
  })).optional(),
});
const correction = z.object({
  taskId:z.number().int().positive(),
  expected:z.string().datetime(),
  target:z.number().int().positive().nullable(),
});

function shift(day: string, delta: number) {
  const date = new Date(day + "T12:00:00");
  date.setDate(date.getDate() + delta);
  return localDay(date);
}

async function settlement(tx: Prisma.TransactionClient, projectId: number, id: number) {
  const cycles = await tx.cycle.findMany({ where: { projectId }, orderBy: [{ startDay: "asc" }, { id: "asc" }] });
  const [current, ...targets] = cycles.filter(c => !c.closedAt);
  if (!current || current.id !== id) throw new BadRequestException("请按顺序结束迭代");
  const today = localDay();
  if (current.startDay > today) throw new BadRequestException("迭代尚未开始，可调整日期或取消空迭代");
  const tasks = await tx.task.findMany({ where: { projectId, cycleId:id }, orderBy:{id:"asc"}, select: {
    id:true,title:true,doneAt:true,createdAt:true,updatedAt:true,dueDay:true,
    parent:{select:{id:true,title:true}},milestone:{select:{id:true,title:true}},
  }});
  const cadence = shift(cycles[cycles.length-1]!.endDay,1);
  const length = dayDiff(current.startDay,current.endDay);
  const dates = (startDay:string) => ({startDay,endDay:shift(startDay,length)});
  const proposed = { today:dates(cadence < today ? today : cadence), cadence:dates(cadence) };
  const expected = createHash("sha256").update(JSON.stringify([current,targets,tasks,proposed])).digest("hex");
  return {current,targets,tasks,proposed,expected,number:cycles.length+1};
}

@Controller("projects/:projectId/cycles")
export class CyclesController {
  constructor(private readonly db: PrismaService) {}

  @Post()
  create(@Param("projectId", ParseIntPipe) projectId: number, @Body(new ZodPipe(create)) dto: z.infer<typeof create>) {
    return this.db.$transaction(async tx => {
      if (!await tx.project.findUnique({ where: { id: projectId } })) throw new NotFoundException("项目不存在");
      const overlap = await tx.cycle.findFirst({ where: {
        projectId, startDay: { lte: dto.endDay }, endDay: { gte: dto.startDay },
      } });
      if (overlap) throw new BadRequestException(`与「${overlap.name}」日期重叠`);
      return tx.cycle.create({ data: { projectId, ...dto } });
    });
  }

  @Post(":id/edit")
  edit(@Param("projectId", ParseIntPipe) projectId: number, @Param("id", ParseIntPipe) id: number,
    @Body(new ZodPipe(create)) dto: z.infer<typeof create>) {
    return this.db.$transaction(async tx => {
      const overlap = await tx.cycle.findFirst({ where: {
        projectId, id: { not: id }, startDay: { lte: dto.endDay }, endDay: { gte: dto.startDay },
      } });
      if (overlap) throw new BadRequestException(`与「${overlap.name}」日期重叠`);
      const result = await tx.cycle.updateMany({ where: { projectId, id, closedAt: null }, data: dto });
      if (!result.count) throw new BadRequestException("迭代已结束或不存在");
      return { id };
    });
  }

  @Post("assign")
  assign(@Param("projectId", ParseIntPipe) projectId: number, @Body(new ZodPipe(assign)) dto: z.infer<typeof assign>) {
    return this.db.$transaction(async tx => {
      const { cycleId } = dto;
      if (cycleId && !await tx.cycle.findFirst({ where: { id: cycleId, projectId, closedAt: null } })) {
        throw new BadRequestException("请选择本项目尚未结束的迭代");
      }
      const ids = [...new Set(dto.ids)];
      const result = await tx.task.updateMany({ where: { projectId, id: { in: ids } }, data: { cycleId } });
      if (result.count !== ids.length) throw new BadRequestException("部分任务已移出本项目，请刷新");
      return result;
    });
  }

  @Post(":id/cancel")
  cancel(@Param("projectId", ParseIntPipe) projectId:number,@Param("id", ParseIntPipe) id:number) {
    return this.db.$transaction(async tx => {
      const deleted = await tx.cycle.deleteMany({where:{
        id,projectId,closedAt:null,startDay:{gt:localDay()},tasks:{none:{}},
      }});
      if (!deleted.count) throw new ConflictException("只能取消尚未开始且没有任务的迭代，请先移出任务");
      return {id};
    });
  }

  @Post(":id/start")
  lockOpening(@Param("projectId", ParseIntPipe) projectId:number,@Param("id", ParseIntPipe) id:number) {
    return this.db.$transaction(async tx => {
      const cycle=await tx.cycle.findFirst({where:{projectId,id,closedAt:null}});
      if(!cycle||cycle.startDay>localDay()) throw new BadRequestException("只能记录已到开始日期的开放迭代");
      if(cycle.snapshot) {
        if(readCycleSnapshot(cycle.snapshot).opening) return {id};
        throw new ConflictException("此迭代已有历史快照");
      }
      const tasks=await tx.task.findMany({where:{projectId,cycleId:id},orderBy:{id:"asc"},select:{id:true,title:true,createdAt:true}});
      const opening={recordedAt:new Date(),tasks};
      await tx.cycle.update({where:{id},data:{snapshot:JSON.stringify({opening})}});
      return {id};
    });
  }

  @Get(":id/finish")
  preview(@Param("projectId", ParseIntPipe) projectId:number,@Param("id", ParseIntPipe) id:number) {
    return this.db.$transaction(tx => settlement(tx,projectId,id));
  }

  @Post(":id/correct")
  correct(@Param("projectId", ParseIntPipe) projectId:number,@Param("id", ParseIntPipe) id:number,
    @Body(new ZodPipe(correction)) input:z.infer<typeof correction>) {
    return this.db.$transaction(async tx => {
      const cycle=await tx.cycle.findFirst({where:{id,projectId,closedAt:{not:null}}});
      const {opening,closing,corrections=[]}=readCycleSnapshot(cycle?.snapshot??null);
      const task=await tx.task.findFirst({where:{id:input.taskId,projectId,doneAt:null},include:{cycle:true}});
      const origin=(closing as {id:number;createdAt:string;doneAt:string|null}[]|null)?.find(row=>
        row?.id===task?.id&&row?.createdAt===task?.createdAt.toISOString()&&!row?.doneAt);
      if(!cycle||!task||!origin)throw new ConflictException("只能纠正该轮结算时未完成且仍在本项目的任务");
      if(task.updatedAt.toISOString()!==input.expected)throw new ConflictException("任务已经变化，请刷新后重试");
      if(task.cycleId===input.target)return {id:task.id};
      const target=input.target===null?null:await tx.cycle.findFirst({where:{id:input.target,projectId,closedAt:null}});
      if(input.target!==null&&!target)throw new BadRequestException("请选择本项目尚未结束的迭代");
      await tx.task.update({where:{id:task.id},data:{cycleId:input.target}});
      await tx.cycle.update({where:{id},data:{snapshot:JSON.stringify({opening,closing,corrections:[...corrections,{
        taskId:task.id,title:task.title,at:new Date(),
        from:task.cycle?.name??"待办池",to:target?.name??"待办池",
      }]})}});
      return {id:task.id};
    });
  }

  @Post(":id/finish")
  finish(@Param("projectId", ParseIntPipe) projectId: number, @Param("id", ParseIntPipe) id: number,
    @Body(new ZodPipe(finish)) dto: z.infer<typeof finish>) {
    return this.db.$transaction(async tx => {
      const {current,targets,tasks,proposed,expected,number} = await settlement(tx,projectId,id);
      if ((dto.destinations || dto.expected) && expected !== dto.expected)
        throw new ConflictException("任务或迭代计划已变化，请重新核对");
      const unfinished = tasks.filter(t => !t.doneAt);
      const choices = new Map(dto.destinations?.map(item => [item.taskId,item]));
      if (dto.destinations && (choices.size !== unfinished.length || choices.size !== dto.destinations.length ||
        unfinished.some(t => !choices.has(t.id)))) throw new ConflictException("请核对每条未完成任务的去向");
      const validTargets = new Map(targets.map(c => [c.id,c]));
      const targetOf = (taskId:number) => choices.get(taskId)?.target === null ? null :
        choices.get(taskId)?.target ?? (dto.rollover ? "next" : null);
      const groups = new Map<number,number[]>();
      for (const t of unfinished) {
        const target = targetOf(t.id);
        if (typeof target === "number" && !validTargets.has(target))
          throw new BadRequestException("请选择本项目尚未结束的迭代");
      }
      const needsNext = unfinished.some(t => targetOf(t.id) === "next");
      const next = needsNext ? targets[0] ?? await tx.cycle.create({
        data:{projectId,name:`迭代 ${number}`,goal:"",...proposed[dto.restart]},
      }) : null;
      const snapshot = tasks.map(task => {
        if (task.doneAt) return task;
        const choice = targetOf(task.id);
        const target = choice === "next" ? next : choice === null ? null : validTargets.get(choice);
        if (target) groups.set(target.id,[...(groups.get(target.id) ?? []),task.id]);
        return {...task,reason:choices.get(task.id)?.reason,destination:target
          ? {name:target.name,startDay:target.startDay,endDay:target.endDay} : null};
      });
      const {opening}=readCycleSnapshot(current.snapshot);
      await tx.cycle.update({ where: { id }, data: { closedAt: new Date(), snapshot: JSON.stringify(opening ? {opening,closing:snapshot} : snapshot) } });
      await tx.task.updateMany({ where: { cycleId: id }, data: { cycleId: null } });
      for (const [cycleId,ids] of groups)
        await tx.task.updateMany({ where: { projectId, id: { in: ids } }, data: { cycleId } });
      return { nextId: next?.id ?? groups.keys().next().value ?? null, moved: unfinished.length };
    });
  }
}

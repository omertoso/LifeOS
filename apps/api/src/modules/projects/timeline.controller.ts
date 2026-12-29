import {recordDates} from "../tasks/date-changes";
import { BadRequestException, Body, ConflictException, Controller, Param, ParseIntPipe, Post } from "@nestjs/common";
import { isRealDay } from "@lifeos/shared";
import { z } from "zod";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";
import { assertDependencies, legacyDependency, taskEdges } from "../tasks/dependencies";

const id = z.number().int().positive();
const day = z.string().refine(isRealDay, "日期无效");
const range = z.object({ startDay: day.nullable(), dueDay: day }).refine(
  r => r.startDay === null || r.startDay <= r.dueDay, "结束日期不能早于开始日期",
);
const plan = z.object({
  changes: z.array(z.object({ id, dates: range.nullish(), expectedUpdatedAt: z.string().datetime().optional() })).min(1).max(200),
  milestoneId: id.nullish(),
}).refine(v => v.milestoneId !== undefined || v.changes.every(c => c.dates !== undefined), "请选择排期");
const links = z.object({ taskId: id, predecessors: z.array(id).max(200), successors: z.array(id).max(200) });

@Controller("projects/:projectId/timeline")
export class TimelineController {
  constructor(private readonly db: PrismaService) {}

  @Post()
  save(@Param("projectId", ParseIntPipe) projectId: number, @Body(new ZodPipe(plan)) dto: z.infer<typeof plan>) {
    return this.db.$transaction(async tx => {
      const tasks = await tx.task.findMany({
        where: { projectId },
        select: { id: true, parentId: true, dueDay: true, doneAt: true, updatedAt: true },
      });
      const before = new Map(tasks.map(t => [t.id, t]));
      const parents = new Map(tasks.map(t => [t.id, t.parentId]));
      const ids = new Set(dto.changes.map(c => c.id));
      if (ids.size !== dto.changes.length || dto.changes.some(c => !parents.has(c.id))) {
        throw new BadRequestException("任务重复或不属于当前项目");
      }
      if (dto.changes.some(c => c.expectedUpdatedAt && c.expectedUpdatedAt !== before.get(c.id)!.updatedAt.toISOString())) {
        throw new ConflictException("任务已在其他位置更新，请重新核对排期");
      }
      if (dto.milestoneId !== undefined) {
        if (dto.milestoneId && !await tx.milestone.findFirst({ where: { id: dto.milestoneId, projectId } })) {
          throw new BadRequestException("里程碑不属于当前项目");
        }
        // 与任务表单一致，整棵任务树共享里程碑，日期仅修改所选项。
        const root = (taskId: number) => {
          let cursor = taskId;
          while (parents.get(cursor)) cursor = parents.get(cursor)!;
          return cursor;
        };
        const roots = new Set([...ids].map(root));
        const family = tasks.filter(t => roots.has(root(t.id))).map(t => t.id);
        await tx.task.updateMany({ where: { projectId, id: { in: family } }, data: { milestoneId: dto.milestoneId } });
      }
      for (const change of dto.changes) {
        if (change.dates === undefined) continue;
        await tx.task.update({ where: { id: change.id }, data: change.dates ??
          { startDay: null, dueDay: null, startMinute: null, endMinute: null } });
      }
      await recordDates(tx,dto.changes.flatMap(c=>{
        const task=before.get(c.id)!;
        return c.dates===undefined||task.doneAt?[]:[{id:c.id,dueDay:task.dueDay,next:c.dates?.dueDay??null}];
      }));
      const versions = await tx.task.findMany({ where: { id: { in: [...ids] } }, select: { id: true, updatedAt: true } });
      return { updated: ids.size, versions };
    });
  }

  @Post("links")
  link(@Param("projectId", ParseIntPipe) projectId: number, @Body(new ZodPipe(links)) dto: z.infer<typeof links>) {
    const { taskId, predecessors, successors } = dto;
    return this.db.$transaction(async tx => {
      const tasks = await tx.task.findMany({ where: { projectId }, select: { id: true } });
      const projectTasks = new Set(tasks.map(task => task.id));
      if ([taskId, ...predecessors, ...successors].some(v => !projectTasks.has(v))) throw new BadRequestException("只能关联当前项目的任务");
      const before = new Set(predecessors);
      const after = new Set(successors);
      const edges = [...[...before].map(beforeId => ({ beforeId, afterId: taskId })),
        ...[...after].map(afterId => ({ beforeId: taskId, afterId }))];
      const graph = await taskEdges(tx);
      const replaced = graph.filter(edge => (edge.beforeId === taskId || edge.afterId === taskId) &&
        projectTasks.has(edge.beforeId) && projectTasks.has(edge.afterId));
      const changing = new Set(replaced.map(edge => `${edge.beforeId}/${edge.afterId}`));
      assertDependencies(graph.filter(edge => !changing.has(`${edge.beforeId}/${edge.afterId}`)), edges);
      if (replaced.length) {
        await tx.taskDependency.deleteMany({ where: { OR: replaced } });
        await tx.entityLink.deleteMany({ where: {
          ...legacyDependency,
          OR: replaced.map(({beforeId, afterId}) => ({ sourceId: beforeId, targetId: afterId })),
        } });
      }
      if (edges.length) await tx.taskDependency.createMany({ data: edges });
      return { linked: edges.length };
    });
  }
}

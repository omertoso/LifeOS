import { BadRequestException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { legacyDependency, taskEdges, type Edge } from "./dependencies";
import { pausedDeadline } from "../projects/pause";

type Tx = Prisma.TransactionClient;
const fields = { id: true, title: true, projectId: true, parentId: true, updatedAt: true } as const;

export async function projectTransfer(
  tx: Tx, roots: number[], projectId: number | null, { rootOnly = false, unassignedOnly = false } = {},
) {
  const first = await tx.task.findMany({ where: { id: { in: roots } }, select: fields, orderBy: { id: "asc" } });
  if (new Set(roots).size !== roots.length || first.length !== roots.length ||
    (rootOnly && first.some(task => task.parentId !== null))) {
    throw new BadRequestException("请选择存在且不重复的顶层任务");
  }
  if (unassignedOnly && first.some(task => task.projectId !== null)) {
    throw new BadRequestException("部分任务已归入项目，请刷新待分配清单");
  }
  if (projectId !== null && !await tx.project.findUnique({ where: { id: projectId }, select: { id: true } })) {
    throw new BadRequestException("目标项目不存在");
  }

  const family = new Map(first.map(task => [task.id, task]));
  let frontier = first;
  while (frontier.length) {
    frontier = (await tx.task.findMany({
      where: { parentId: { in: frontier.map(task => task.id) } }, select: fields, orderBy: { id: "asc" },
    })).filter(task => !family.has(task.id));
    for (const task of frontier) family.set(task.id, task);
  }
  const tasks = [...family.values()].sort((a, b) => a.id - b.id);
  const moving = tasks.filter(task => task.projectId !== projectId);
  const moved = new Set(moving.map(task => task.id));
  const ids = [...moved];
  const pairs = await taskEdges(tx, ids);
  const refs = [...new Set(pairs.flatMap(edge => [edge.beforeId, edge.afterId]))];
  const lookup = new Map((await tx.task.findMany({
    where: { id: { in: refs } }, select: { id: true, title: true, projectId: true },
  })).map(task => [task.id, task]));
  const edges = pairs.flatMap(edge => {
    const before = lookup.get(edge.beforeId), after = lookup.get(edge.afterId);
    return before && after ? [{ ...edge, before, after }] : [];
  });
  const futureProject = (task: { id: number; projectId: number | null }) => moved.has(task.id) ? projectId : task.projectId;
  const preserve = edges.filter(edge => futureProject(edge.before) === futureProject(edge.after));
  const cut = edges.filter(edge => futureProject(edge.before) !== futureProject(edge.after));
  const expected = createHash("sha256").update(JSON.stringify({ projectId, tasks, edges })).digest("hex");
  return {
    expected, ids, family: tasks.map(task => task.id), preserve: preserve.map(({beforeId, afterId}) => ({ beforeId, afterId })),
    cut: cut.map(({beforeId, afterId}) => ({ beforeId, afterId })),
    preview: {
      expected, affected: ids.length, innerLinks: preserve.length,
      broken: cut.map(({before, after}) => ({ before, after })),
    },
  };
}

export async function finishTransfer(tx: Tx, impact: { ids: number[]; preserve: Edge[]; cut: Edge[] }) {
  if (impact.preserve.length) await tx.taskDependency.createMany({ data: impact.preserve });
  if (impact.ids.length) await tx.entityLink.deleteMany({ where: { ...pausedDeadline, targetId: { in: impact.ids } } });
  for (const { beforeId, afterId } of impact.cut) {
    await tx.entityLink.deleteMany({ where: { ...legacyDependency, sourceId: beforeId, targetId: afterId } });
  }
}

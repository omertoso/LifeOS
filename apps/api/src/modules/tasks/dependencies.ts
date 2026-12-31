import { BadRequestException } from "@nestjs/common";
import { Prisma } from "@prisma/client";

type Tx = Prisma.TransactionClient;
export type Edge = { beforeId: number; afterId: number };
type Blocker = { id: number; title: string };
const dependencyRows = Prisma.sql`
  SELECT beforeId, afterId FROM TaskDependency
  UNION
  SELECT sourceId, targetId FROM EntityLink
  WHERE sourceType = 'task' AND targetType = 'task' AND relation = 'blocks'`;

export function taskEdges(db: Tx, ids?: number[]) {
  if (ids && !ids.length) return Promise.resolve([] as Edge[]);
  return db.$queryRaw<Edge[]>`
    SELECT beforeId, afterId FROM (${dependencyRows})
    ${ids ? Prisma.sql`WHERE beforeId IN (${Prisma.join(ids)}) OR afterId IN (${Prisma.join(ids)})` : Prisma.empty}
    ORDER BY beforeId, afterId`;
}

export async function activeBlockers(db: Tx, ids: number[]) {
  if (!ids.length) return new Map<number, Blocker[]>();
  const rows = await db.$queryRaw<(Blocker & { afterId: number })[]>`
    SELECT edge.afterId, task.id, task.title FROM (${dependencyRows}) AS edge
    JOIN Task AS task ON task.id = edge.beforeId
    WHERE edge.afterId IN (${Prisma.join(ids)}) AND task.doneAt IS NULL
    ORDER BY edge.afterId, task.id`;
  const result = new Map<number, Blocker[]>();
  for (const { afterId, ...task } of rows) {
    const list = result.get(afterId) ?? [];
    list.push(task);
    result.set(afterId, list);
  }
  return result;
}

export function assertDependencies(edges: Edge[], additions: Edge[]) {
  // Topological traversal also scales to a full backup with long dependency chains.
  const graph = new Map<number, number[]>();
  const incoming = new Map<number, number>();
  for (const { beforeId, afterId } of [...edges, ...additions]) {
    const targets = graph.get(beforeId) ?? [];
    targets.push(afterId);
    graph.set(beforeId, targets);
    if (!incoming.has(beforeId)) incoming.set(beforeId, 0);
    incoming.set(afterId, (incoming.get(afterId) ?? 0) + 1);
  }
  const pending = [...incoming.keys()].filter(id => incoming.get(id) === 0);
  while (pending.length) {
    const id = pending.pop()!;
    incoming.delete(id);
    for (const target of graph.get(id) ?? []) {
      const remaining = incoming.get(target)! - 1;
      incoming.set(target, remaining);
      if (!remaining) pending.push(target);
    }
  }
  if (incoming.size) throw new BadRequestException("前后置任务形成循环依赖");
}

export const legacyDependency = { sourceType: "task", targetType: "task", relation: "blocks" } as const;

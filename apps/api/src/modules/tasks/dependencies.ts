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
  const graph = new Map<number, number[]>();
  for (const { beforeId, afterId } of [...edges, ...additions]) {
    const targets = graph.get(beforeId) ?? [];
    targets.push(afterId);
    graph.set(beforeId, targets);
  }
  for (const { beforeId, afterId } of additions) {
    const pending = [afterId];
    const visited = new Set<number>();
    while (pending.length) {
      const current = pending.pop()!;
      if (current === beforeId) throw new BadRequestException("前后置任务形成循环依赖");
      if (visited.has(current)) continue;
      visited.add(current);
      pending.push(...(graph.get(current) ?? []));
    }
  }
}

export const legacyDependency = { sourceType: "task", targetType: "task", relation: "blocks" } as const;

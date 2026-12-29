import { ConflictException } from "@nestjs/common";
import { Prisma } from "@prisma/client";

export async function assertCanComplete(tx: Prisma.TransactionClient, ids: number[]) {
  if (!ids.length) return;
  const pending = await tx.$queryRaw<{ id: number }[]>`
    WITH RECURSIVE descendants(id) AS (
      SELECT id FROM Task WHERE parentId IN (${Prisma.join(ids)})
      UNION
      SELECT task.id FROM Task task JOIN descendants ON task.parentId = descendants.id
    )
    SELECT task.id FROM Task task JOIN descendants ON task.id = descendants.id
    WHERE task.doneAt IS NULL AND task.id NOT IN (${Prisma.join(ids)}) LIMIT 1
  `;
  if (pending.length) throw new ConflictException("还有未完成的子任务，请先完成子任务");
}

export async function reopenAncestors(tx: Prisma.TransactionClient, ids: number[]) {
  const ancestors = await completedAncestors(tx, ids);
  if (ancestors.length) await tx.task.updateMany({
    where: { id: { in: ancestors.map(task => task.id) } }, data: { doneAt: null },
  });
  return ancestors.length;
}

export async function completedAncestors(tx: Prisma.TransactionClient, ids: number[]) {
  if (!ids.length) return [];
  return tx.$queryRaw<{ id: number; title: string }[]>`
    WITH RECURSIVE parents(id) AS (
      SELECT parentId FROM Task WHERE id IN (${Prisma.join(ids)}) AND parentId IS NOT NULL
      UNION
      SELECT task.parentId FROM Task task JOIN parents ON task.id = parents.id
      WHERE task.parentId IS NOT NULL
    )
    SELECT task.id, task.title FROM Task task JOIN parents ON task.id = parents.id
    WHERE task.doneAt IS NOT NULL ORDER BY task.id
  `;
}

export async function savedCompletionParents(tx: Prisma.TransactionClient, ids: number[]) {
  const grouped = new Map<number, { id: number; title: string }[]>();
  if (!ids.length) return grouped;
  const rows = await tx.$queryRaw<{ childId: number; id: number; title: string }[]>`
    WITH RECURSIVE parents(childId,id) AS (
      SELECT id,parentId FROM Task WHERE id IN (${Prisma.join(ids)}) AND parentId IS NOT NULL
      UNION
      SELECT parents.childId,task.parentId FROM parents JOIN Task task ON task.id = parents.id
      WHERE task.parentId IS NOT NULL
    )
    SELECT parents.childId, task.id, task.title FROM parents JOIN Task task ON task.id = parents.id
    WHERE task.doneAt IS NOT NULL ORDER BY parents.childId, task.id
  `;
  for (const { childId, ...task } of rows) {
    const parents = grouped.get(childId) ?? [];
    parents.push(task);
    grouped.set(childId, parents);
  }
  return grouped;
}

export async function completionExceptions(tx: Prisma.TransactionClient, ids: number[]) {
  if (!ids.length) return new Set<number>();
  const rows = await tx.$queryRaw<{ id: number }[]>`
    WITH RECURSIVE family(root, id) AS (
      SELECT p.id, child.id FROM Task p JOIN Task child ON p.id = child.parentId
      WHERE p.doneAt IS NOT NULL AND p.id IN (${Prisma.join(ids)})
      UNION
      SELECT family.root, task.id FROM Task task JOIN family ON task.parentId = family.id
    )
    SELECT DISTINCT family.root AS id FROM family JOIN Task t ON t.id = family.id WHERE t.doneAt IS NULL
  `;
  return new Set(rows.map(row => row.id));
}

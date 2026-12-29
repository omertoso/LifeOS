import type { Prisma } from "@prisma/client";

export const pausedDeadline = { sourceType: "project", targetType: "task", relation: "paused_due" } as const;

export async function visiblePausedDeadlines(db: Prisma.TransactionClient) {
  const rows = await db.$queryRaw<{ id: number }[]>`
    SELECT t.id FROM EntityLink l JOIN Task t ON t.id = l.targetId AND t.projectId = l.sourceId
    JOIN Project p ON p.id = l.sourceId
    WHERE l.sourceType = 'project' AND l.targetType = 'task' AND l.relation = 'paused_due'
      AND p.status = 'paused' AND t.dueDay IS NOT NULL AND t.doneAt IS NULL`;
  return rows.map(t => t.id);
}

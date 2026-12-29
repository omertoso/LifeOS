import type { PrismaService } from "../../prisma/prisma.service";

// Reconstruct from the current due date. Rescheduling and reopening do not
// have an event log, so this is not a historical snapshot of deleted dates.
export async function backlog(db: PrismaService, start: Date, end: Date, endDay: string, today: string) {
  const opening = start.getTime();
  const past = endDay < today;
  const cutoff = past ? end.getTime() : Date.now();
  const counts = { opening: 0, added: 0, closing: 0 };
  if (opening > cutoff) return counts;
  const tasks = await db.task.findMany({
    where: {
      createdAt: { lte: new Date(cutoff) },
      dueDay: past ? { lte: endDay } : { lt: today },
      OR: [{ doneAt: null }, { doneAt: { gte: start } }],
    },
    select: { dueDay: true, doneAt: true, createdAt: true },
  });
  for (const t of tasks) {
    if (!t.dueDay) continue;
    const due = new Date(t.dueDay + "T23:59:59.999").getTime();
    const done = t.doneAt?.getTime() ?? Infinity;
    if (!Number.isFinite(due) || done <= due) continue;
    if (due < opening && t.createdAt.getTime() < opening) counts.opening++;
    else counts.added++;
    if (done > cutoff) counts.closing++;
  }
  return counts;
}

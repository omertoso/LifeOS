import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { isRealDay } from "@lifeos/shared";

type Tx = Prisma.TransactionClient;
type Change = { id: number; dueDay: string | null; next: string | null };
const prefix = "due_move/";
const scope = { sourceType: "task", targetType: "task" };

// A private self-link keeps the change with the task through recycling and restore.
// The public links API only exposes related/blocks.
export async function recordDates(tx: Tx, changes: Change[]) {
  const batch = randomUUID();
  const data = changes
    .filter((c) => c.dueDay !== c.next)
    .map((c) => ({
      ...scope,
      sourceId: c.id,
      targetId: c.id,
      relation: prefix + [c.dueDay ?? "-", c.next ?? "-", batch].join("/"),
    }));
  if (data.length) await tx.entityLink.createMany({ data });
}

type Move = { at: Date; from: string; to: string; reversed: boolean };
export async function dateReview(tx: Tx, start: string, end: string) {
  const records = await tx.entityLink.findMany({
    where: {
      ...scope,
      relation: { startsWith: prefix },
      createdAt: { gte: new Date(start + "T00:00:00"), lte: new Date(end + "T23:59:59.999") },
    },
    orderBy: { id: "asc" },
    select: { sourceId: true, targetId: true, createdAt: true, relation: true },
  });
  const groups = new Map<number, { moves: Move[]; stack: Move[] }>();
  for (const record of records) {
    const [, from, to] = record.relation.split("/");
    if (
      record.sourceId !== record.targetId ||
      !from ||
      !to ||
      from === to ||
      !(from === "-" || isRealDay(from)) ||
      !(to === "-" || isRealDay(to))
    )
      continue;
    const group = groups.get(record.sourceId) ?? { moves: [] as Move[], stack: [] as Move[] };
    const move = { from, to, at: record.createdAt, reversed: false };
    const last = group.stack[group.stack.length - 1];
    if (last && last.to === from && last.from === to) {
      last.reversed = true;
      move.reversed = true;
      group.stack.pop();
    } else group.stack.push(move);
    group.moves.push(move);
    groups.set(record.sourceId, group);
  }
  if (!groups.size) return [];
  const tasks = await tx.task.findMany({
    where: { id: { in: [...groups.keys()] } },
    select: { id: true, title: true },
  });
  return tasks
    .flatMap((task) => {
      const group = groups.get(task.id)!;
      const delays = group.stack.filter((m) => m.from !== "-" && m.to !== "-" && m.to > m.from).length;
      return delays ? [{ ...task, delays, moves: group.moves }] : [];
    })
    .sort((a, b) => b.delays - a.delays || a.id - b.id);
}

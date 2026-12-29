import type { Prisma } from "@prisma/client";
import { practice } from "./learning-practice";
import { scheduled } from "./learning-schedule";

// All sections are read from the same SQLite snapshot. Never dereference a remote URL.
export async function learningExport(tx: Prisma.TransactionClient, id: number) {
  const { question, rows, goal, resolved } = await practice(tx, id);
  const origin = Number(question.reportKey?.split("/")[1]);
  const plans = await scheduled(tx, id);
  const refs = await tx.note.findMany({
    where: { reportKey: { startsWith: "learning-ref/" + id + "/" } },
    select: { id: true, reportKey: true, body: true, createdAt: true },
    orderBy: { id: "asc" },
  });
  const sources = refs.map(({ reportKey, ...row }) => {
    const [, , kind, key] = reportKey!.split("/");
    return { ...row, kind, target: Number(key) || null };
  });
  const targets = (kind: string) => sources.flatMap((s) => (s.kind === kind && s.target ? [s.target] : []));
  const existingNotes = new Set(
    (await tx.note.findMany({ where: { id: { in: targets("note") } }, select: { id: true } })).map((n) => n.id),
  );
  const existingArticles = new Set(
    (await tx.readingArticle.findMany({ where: { id: { in: targets("rss") } }, select: { id: true } })).map(
      (a) => a.id,
    ),
  );
  const evidence = await tx.entityLink.findMany({
    where: {
      OR: [
        { sourceType: "note", sourceId: id, targetType: "note", relation: "learning_reference" },
        {
          sourceType: "note",
          targetType: "note",
          targetId: id,
          relation: { in: ["learning_attempt", "learning_feedback", "outcome_resolves"] },
        },
        { sourceType: "note", sourceId: id, targetType: "task", relation: { startsWith: "learning_schedule/" } },
      ],
    },
    select: { sourceId: true, targetId: true, relation: true },
  });
  const known = new Set([...rows, ...refs].map((n) => n.id));
  const planIds = new Set(plans.map((t) => t.id));
  const missing = new Set<string>();
  for (const e of evidence) {
    if (e.relation.startsWith("learning_schedule/")) {
      if (!planIds.has(e.targetId)) missing.add("实践任务 #" + e.targetId);
    } else {
      const note = e.relation === "learning_reference" ? e.targetId : e.sourceId;
      if (!known.has(note)) missing.add("学习记录 #" + note);
    }
  }
  const taskIds = new Set(rows.flatMap((r) => ("taskId" in r && r.taskId ? [r.taskId] : [])));
  if (Number.isSafeInteger(origin) && origin > 0) taskIds.add(origin);
  const existingTasks = new Set(
    (await tx.task.findMany({ where: { id: { in: [...taskIds] } }, select: { id: true } })).map((t) => t.id),
  );
  for (const task of taskIds)
    if (!existingTasks.has(task)) missing.add((task === origin ? "原任务 #" : "实践任务 #") + task);
  return {
    question: {
      id,
      title: question.title,
      body: question.body,
      createdAt: question.createdAt,
      origin: existingTasks.has(origin) ? origin : null,
    },
    exportedAt: new Date(),
    goal,
    resolved,
    plans,
    rows,
    missing: [...missing],
    sources: sources.map((s) => ({
      ...s,
      available:
        s.kind === "obsidian"
          ? null
          : !!s.target && (s.kind === "rss" ? existingArticles : existingNotes).has(s.target),
    })),
  };
}

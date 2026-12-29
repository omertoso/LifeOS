import { ConflictException, NotFoundException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { isRealDay, localDay } from "@lifeos/shared";
import { createHash } from "node:crypto";
import { z } from "zod";

type Tx = Prisma.TransactionClient;
const digest = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const prefix = (id: number) => "trial-result/" + id + "/";
export const verdict = z.object({
  version: z.string().length(64),
  decision: z.enum(["保留方法", "继续试验", "寻求帮助", "放弃目标"]),
  observation: z.string().trim().min(1).max(1500),
  evidence: z.array(z.number().int().positive()).max(20),
});

export async function trialReview(tx: Tx, id: number) {
  const trial = await tx.note.findUnique({
    where: { id },
    select: { reportKey: true, createdAt: true, body: true },
  });
  const [kind, source, , day] = trial?.reportKey?.split("/") ?? [];
  const question = Number(source);
  if (!trial || kind !== "trial" || !day || !isRealDay(day) || !Number.isSafeInteger(question) || question <= 0)
    throw new NotFoundException("未找到原试验");
  const links = await tx.entityLink.findMany({
    where: { sourceType: "note", sourceId: id, relation: { in: ["trial_check", "trial_evidence"] } },
    select: { relation: true, targetId: true },
  });
  const check = links.find((e) => e.relation === "trial_check");
  const task = check
    ? await tx.task.findUnique({ where: { id: check.targetId }, select: { id: true, dueDay: true, doneAt: true } })
    : null;
  const before = links.filter((e) => e.relation === "trial_evidence").map((e) => e.targetId);
  const solutions = await tx.entityLink.findMany({
    where: { sourceType: "note", targetType: "note", relation: "outcome_resolves", targetId: question },
    select: { sourceId: true },
  });
  const solutionIds = new Set(solutions.map((s) => s.sourceId));
  const notes = await tx.note.findMany({
    where: {
      OR: [
        { id: { in: before } },
        {
          AND: [
            { OR: [{ createdAt: { gt: trial.createdAt } }, { createdAt: trial.createdAt, id: { gt: id } }] },
            {
              OR: [
                { reportKey: { startsWith: "learning-step/" + question + "/" } },
                { id: { in: [...solutionIds] } },
              ],
            },
          ],
        },
      ],
    },
    select: { id: true, reportKey: true, body: true, createdAt: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const baseline = new Set(before);
  const entries = notes.map((n) => ({
    id: n.id,
    previous: baseline.has(n.id),
    createdAt: n.createdAt,
    label:
      solutionIds.has(n.id) || n.reportKey?.split("/")[2] === "resolution"
        ? "解决办法"
        : n.reportKey?.split("/")[2] === "feedback"
          ? "反馈"
          : "尝试",
    body: n.body,
  }));
  const results = await tx.note.findMany({
    where: { reportKey: { startsWith: prefix(id) } },
    select: { id: true, body: true, createdAt: true },
    orderBy: { id: "desc" },
  });
  const version = digest([id, trial, entries, results.map((r) => r.id)]);
  return {
    day,
    question,
    task,
    entries,
    results,
    version,
    due: localDay() >= day,
    missing: before.length - entries.filter((e) => e.previous).length,
  };
}

export async function recordVerdict(tx: Tx, id: number, input: z.infer<typeof verdict>) {
  const reportKey = prefix(id) + digest(input);
  const prior = await tx.note.findUnique({ where: { reportKey }, select: { id: true } });
  if (prior) return prior;
  const state = await trialReview(tx, id);
  if (!state.due) throw new ConflictException("尚未到验证日期");
  if (state.version !== input.version) throw new ConflictException("证据或结论已变化，请核对后再保存");
  const selected = state.entries.filter((e) => !e.previous && input.evidence.includes(e.id));
  if (selected.length !== input.evidence.length) throw new ConflictException("请选择此试验之后的有效记录");
  const body = [
    "试验 #" + id + " · 原定验证日 " + state.day,
    "我的决定 · " + input.decision,
    input.observation,
    selected.length ? "引用的后续证据" : "本次未引用后续记录",
    ...selected.map((e) => e.label + " #" + e.id + " · " + e.createdAt.toISOString() + "\n" + e.body),
  ].join("\n\n");
  const note = await tx.note.create({
    data: { reportKey, inbox: false, title: "试验 #" + id + " · " + input.decision, tags: "试验结论", body },
    select: { id: true },
  });
  await tx.entityLink.createMany({
    data: [
      { sourceType: "note", sourceId: note.id, targetType: "note", targetId: id, relation: "trial_verdict" },
      ...selected.map((e) => ({
        sourceType: "note",
        sourceId: note.id,
        targetType: "note",
        targetId: e.id,
        relation: "verdict_evidence",
      })),
    ],
  });
  return note;
}

// A task is only a reminder. Reconstruct the week from dated evidence, even after task deletion.
export async function dueTrials(tx: Tx, start: string, end: string, now = new Date()) {
  const today = localDay(now);
  const asOf = end < today ? end : today;
  if (asOf < start) return { asOf, items: [] };
  const cutoff = end < today ? new Date(end + "T23:59:59.999") : now;
  const notes = await tx.note.findMany({
    where: {
      createdAt: { lte: cutoff },
      OR: [{ reportKey: { startsWith: "trial/" } }, { reportKey: { startsWith: "trial-result/" } }],
    },
    select: { id: true, title: true, reportKey: true, createdAt: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const results = new Map<number, { id: number; title: string; day: string }>();
  for (const note of notes) {
    if (!note.reportKey?.startsWith("trial-result/")) continue;
    const trial = Number(note.reportKey.split("/")[1]);
    if (!results.has(trial)) results.set(trial, { id: note.id, title: note.title, day: localDay(note.createdAt) });
  }
  const items = notes.flatMap((note) => {
    if (!note.reportKey?.startsWith("trial/")) return [];
    const [, , week, due] = note.reportKey.split("/");
    if (!due || !isRealDay(due) || due > asOf) return [];
    const result = results.get(note.id);
    if (result && result.day < start) return [];
    return [{ id: note.id, title: note.title, week, due, result: result ?? null }];
  });
  items.sort((a, b) => Number(!!a.result) - Number(!!b.result) || a.due.localeCompare(b.due) || a.id - b.id);
  return { asOf, items };
}

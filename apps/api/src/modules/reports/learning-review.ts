import { createHash } from "node:crypto";
import { ConflictException } from "@nestjs/common";
import { z } from "zod";
import { isRealDay } from "@lifeos/shared";
import type { Prisma } from "@prisma/client";
import { attemptMetadata } from "../tasks/learning-practice";

type RecordItem = {
  id: number;
  at: Date;
  previous: boolean;
  kind: "attempt" | "feedback" | "resolution";
  assessment?: string;
  preview: string;
  revision: string;
};

export async function learningReview(tx: Prisma.TransactionClient, start: Date) {
  const previous = new Date(start),
    until = new Date(start);
  previous.setDate(previous.getDate() - 7);
  until.setDate(until.getDate() + 7);
  const window = { gte: previous, lt: until };
  // A solution entered from the KR or review has no learning-step key.
  const solutions = await tx.entityLink.findMany({
    where: { sourceType: "note", targetType: "note", relation: "outcome_resolves", createdAt: window },
    select: { sourceId: true, targetId: true },
  });
  const solved = new Map(solutions.map((e) => [e.sourceId, e.targetId]));
  const items = await tx.note.findMany({
    where: {
      createdAt: window,
      OR: [{ reportKey: { startsWith: "learning-step/" } }, { id: { in: [...solved.keys()] } }],
    },
    select: { id: true, createdAt: true, body: true, reportKey: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const byQuestion = new Map<number, RecordItem[]>();
  for (const item of items) {
    const parts = item.reportKey?.split("/");
    const q = solved.get(item.id) ?? Number(parts?.[1]);
    const kind = solved.has(item.id) ? "resolution" : parts?.[2];
    if (!Number.isSafeInteger(q) || q < 1 || !(kind === "attempt" || kind === "feedback" || kind === "resolution"))
      continue;
    const list = byQuestion.get(q) ?? [];
    list.push({
      id: item.id,
      at: item.createdAt,
      previous: item.createdAt < start,
      kind,
      ...attemptMetadata(item.reportKey),
      preview: item.body.slice(0, 220),
      revision: digest(item.body),
    });
    byQuestion.set(q, list);
  }
  const ids = [...byQuestion].filter(([, list]) => list.some((e) => !e.previous)).map(([id]) => id);
  if (!ids.length) return [];
  const questions = await tx.note.findMany({
    where: { id: { in: ids }, reportKey: { startsWith: "learning/" }, createdAt: { lt: until } },
    select: { id: true, body: true },
    orderBy: { id: "desc" },
  });
  const trials = await tx.note.findMany({
    where: { reportKey: { startsWith: "trial/" }, createdAt: { gte: start, lt: until } },
    select: { id: true, reportKey: true, createdAt: true },
    orderBy: { id: "desc" },
  });
  const byId = new Map<number, { id: number; day: string }[]>();
  for (const t of trials) {
    const [, question, , day] = t.reportKey!.split("/");
    if (!day) continue;
    const list = byId.get(Number(question)) ?? [];
    list.push({ id: t.id, day });
    byId.set(Number(question), list);
  }
  return questions.map((q) => ({
    id: q.id,
    title: q.body.split("\n")[0]!.slice(0, 120),
    entries: byQuestion.get(q.id)!,
    trials: byId.get(q.id) ?? [],
    version: digest([q.id, q.body, byQuestion.get(q.id), byId.get(q.id) ?? []]),
  }));
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
const statement = z.string().trim().min(1).max(500);
export const trialInput = z.object({
  question: z.number().int().positive(),
  period: z.string().regex(/^\d{4}-W\d{2}$/),
  version: z.string().length(64),
  hypothesis: statement,
  change: statement,
  expectation: statement,
  stop: statement,
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(isRealDay),
});

export async function createTrial(
  tx: Prisma.TransactionClient,
  input: z.infer<typeof trialInput>,
  start: Date,
  today: string,
  period: string,
) {
  const reportKey = ["trial", input.question, input.period, input.day, digest(input)].join("/");
  const prior = await tx.note.findUnique({ where: { reportKey }, select: { id: true } });
  if (prior) return prior;
  if (input.period !== period || input.day <= today)
    throw new ConflictException("请在本周复盘中选择今天之后的验证日期");
  const row = (await learningReview(tx, start)).find((q) => q.id === input.question);
  if (!row || row.version !== input.version) throw new ConflictException("学习证据或试验已变化，请重新核对");
  const labels = { attempt: "尝试", feedback: "反馈", resolution: "解决办法" };
  const evidence = row.entries
    .map((e) =>
      [
        e.previous ? "上周" : "本周",
        e.at.toISOString(),
        labels[e.kind] + " #" + e.id,
        e.assessment === "independent"
          ? "独立完成"
          : e.assessment === "blocked"
            ? "仍未完成"
            : e.assessment === "assisted"
              ? "借助帮助完成"
              : "",
        e.preview,
      ]
        .filter(Boolean)
        .join(" · "),
    )
    .join("\n\n");
  const note = await tx.note.create({
    data: {
      reportKey,
      inbox: false,
      tags: "改进试验",
      title: ("改进试验 · " + input.change).slice(0, 120),
      body: [
        period + " · 学习问题 #" + row.id + " · " + row.title,
        "我的判断\n" + input.hypothesis,
        "只改变这一点\n" + input.change,
        "预期变化\n" + input.expectation,
        "验证日期 · " + input.day,
        "停止条件\n" + input.stop,
        "提出时的证据摘要（每条最多 220 字）",
        evidence,
      ].join("\n\n"),
    },
    select: { id: true },
  });
  const task = await tx.task.create({
    data: {
      title: ("验证试验 · " + input.change).slice(0, 200),
      dueDay: input.day,
      notes: ["改进试验 #" + note.id, "预期变化\n" + input.expectation, "停止条件\n" + input.stop].join("\n\n"),
    },
    select: { id: true },
  });
  await tx.entityLink.createMany({
    data: [
      { sourceType: "note", sourceId: note.id, targetType: "note", targetId: row.id, relation: "trial_question" },
      { sourceType: "note", sourceId: note.id, targetType: "task", targetId: task.id, relation: "trial_check" },
      ...row.entries.map((e) => ({
        sourceType: "note",
        sourceId: note.id,
        targetType: "note",
        targetId: e.id,
        relation: "trial_evidence",
      })),
    ],
  });
  return note;
}

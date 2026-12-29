import type { Prisma } from "@prisma/client";
import { ConflictException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { z } from "zod";

const scope = { sourceType: "goal", targetType: "note", relation: "quarter_commitment" };
const projectScope = { sourceType: "note", targetType: "project", relation: "quarter_project" };
type Tx = Prisma.TransactionClient;
export const commitment = z.object({
  projectId: z.number().int().positive(),
  period: z.string().regex(/^\d{4}-Q[1-4]$/),
  action: z.enum(["启动", "延续", "调整", "结束"]),
  text: z.string().trim().min(1).max(1200),
  expected: z.number().int().positive().nullable(),
  goalTitle: z.string(),
  projectName: z.string(),
  deadline: z.string().nullable(),
});

export async function commitments(tx: Tx, id: number) {
  const edges = await tx.entityLink.findMany({
    where: { ...scope, sourceId: id },
    orderBy: { id: "desc" },
    select: { targetId: true },
  });
  if (!edges.length) return [];
  const ids = edges.map((e) => e.targetId);
  const notes = await tx.note.findMany({
    where: { id: { in: ids }, reportKey: { startsWith: "commitment/" } },
    select: { id: true, title: true, body: true, createdAt: true, reportKey: true },
  });
  const projects = await tx.entityLink.findMany({
    where: { ...projectScope, sourceId: { in: ids } },
    select: { sourceId: true, targetId: true },
  });
  const projectByNote = new Map(projects.map((e) => [e.sourceId, e.targetId]));
  const byId = new Map(notes.map((n) => [n.id, n]));
  return ids.flatMap((key) => {
    const note = byId.get(key);
    if (!note) return [];
    const { reportKey, ...data } = note;
    return [{ ...data, period: reportKey!.split("/")[1]!, projectId: projectByNote.get(key) ?? null }];
  });
}

export async function addCommitment(tx: Tx, id: number, input: z.infer<typeof commitment>) {
  const reportKey =
    "commitment/" +
    input.period +
    "/" +
    createHash("sha256")
      .update(JSON.stringify([id, input]))
      .digest("hex");
  const existing = await tx.note.findUnique({ where: { reportKey }, select: { id: true } });
  if (existing) return existing;
  const goal = await tx.goal.findUniqueOrThrow({ where: { id } });
  const project = await tx.project.findUnique({ where: { id: input.projectId } });
  const edge = await tx.entityLink.findFirst({
    where: {
      relation: "related",
      OR: [
        { sourceType: "goal", sourceId: id, targetType: "project", targetId: input.projectId },
        { sourceType: "project", sourceId: input.projectId, targetType: "goal", targetId: id },
      ],
    },
  });
  if (
    !project ||
    !edge ||
    goal.stage === "archived" ||
    goal.title !== input.goalTitle ||
    project.name !== input.projectName ||
    goal.deadline !== input.deadline
  )
    throw new ConflictException("目标或项目已变化，请重新核对关联");
  const previous = (await commitments(tx, id)).find(
    (n) => n.projectId === project.id && n.period === input.period,
  );
  if ((previous?.id ?? null) !== input.expected) throw new ConflictException("该季度已有新记录，请核对后再保存");
  const note = await tx.note.create({
    data: {
      title: input.period + " · " + input.action + " · " + project.name,
      reportKey,
      tags: "季度承诺",
      inbox: false,
      body: [
        goal.objective || "未归类",
        goal.title,
        "原截止日 " + (goal.deadline ?? "未设定"),
        "当时进度 " + goal.progressValue + " / " + goal.targetValue + (goal.unit ?? ""),
        input.period + " · " + project.name + " · " + input.action,
        input.text,
      ].join("\n\n"),
    },
    select: { id: true },
  });
  await tx.entityLink.createMany({
    data: [
      { ...scope, sourceId: id, targetId: note.id },
      { ...projectScope, sourceId: note.id, targetId: project.id },
    ],
  });
  return note;
}

// Match the ordering used by the KR editor. Retain orphaned decisions separately.
export async function commitmentIndex(tx: Tx, periods?: string[]) {
  const notes = await tx.note.findMany({
    where: periods ? { OR: periods.map(period => ({ reportKey: { startsWith: "commitment/" + period + "/" } })) }
      : { reportKey: { startsWith: "commitment/" } },
    select: { id: true, title: true, createdAt: true, reportKey: true },
  });
  if (!notes.length) return [];
  const goals = await tx.entityLink.findMany({
    where: scope,
    orderBy: { id: "desc" },
    select: { id: true, sourceId: true, targetId: true },
  });
  const projects = await tx.entityLink.findMany({
    where: projectScope,
    select: { sourceId: true, targetId: true },
  });
  const goalByNote = new Map(goals.map((e) => [e.targetId, e]));
  const projectByNote = new Map(projects.map((e) => [e.sourceId, e.targetId]));
  const seen = new Set<string>();
  const rank = (id: number) => goalByNote.get(id)?.id ?? 0;
  return notes
    .sort((a, b) => rank(b.id) - rank(a.id) || b.id - a.id)
    .flatMap(({ reportKey, ...note }) => {
      const period = reportKey!.split("/")[1];
      if (!period || !/^\d{4}-Q[1-4]$/.test(period)) return [];
      const goalId = goalByNote.get(note.id)?.sourceId ?? null;
      const projectId = projectByNote.get(note.id) ?? null;
      if (goalId !== null && projectId !== null) {
        const key = [period, goalId, projectId].join("/");
        if (seen.has(key)) return [];
        seen.add(key);
      }
      return [{ ...note, period, goalId, projectId }];
    });
}

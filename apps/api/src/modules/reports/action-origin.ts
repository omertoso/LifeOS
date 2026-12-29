import { createHash } from "node:crypto";
import { nextTaskLink } from "../projects/next-task";
import type { Prisma } from "@prisma/client";

type Tx = Prisma.TransactionClient;
export const actionOrigin = (period: string) => "来自 " + period + " 复盘";

// A decision may be scheduled before the report note exists. Both ends of this
// private marker follow the task through recycle and ID remapping on import.
const scope = { sourceType: "task", targetType: "task" };
const prefix = "review-action:";
const key = (period: string, decision: string) =>
  prefix + period + ":" + createHash("sha256").update(decision).digest("hex");

export async function reportActions(tx: Tx, period: string) {
  const origin = actionOrigin(period);
  const marks = await tx.entityLink.findMany({
    where: { ...scope, relation: { startsWith: prefix + period + ":" } },
    select: { sourceId: true },
  });
  return tx.task.findMany({
    where: {
      OR: [
        { id: { in: marks.map((m) => m.sourceId) } },
        { notes: origin },
        { notes: { startsWith: origin + "\n" } },
      ],
    },
    select: { id: true, title: true, doneAt: true, project: { select: { id: true, name: true, status: true } } },
    orderBy: { id: "asc" },
  });
}

export async function findAction(tx: Tx, period: string, decision: string) {
  const relation = key(period, decision);
  const mark = await tx.entityLink.findFirst({
    where: { ...scope, relation },
    select: { sourceId: true },
    orderBy: { id: "asc" },
  });
  if (mark) {
    const task = await tx.task.findUnique({ where: { id: mark.sourceId }, select: { id: true } });
    if (task) return task;
  }
  const origin = actionOrigin(period);
  const legacy = await tx.task.findMany({
    where: { OR: [{ notes: origin + "\n" + decision }, { notes: origin, title: decision }] },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  if (!legacy.length) return;
  const marked = await tx.entityLink.findMany({
    where: { ...scope, sourceId: { in: legacy.map((t) => t.id) }, relation: { startsWith: prefix } },
    select: { sourceId: true },
  });
  const ids = new Set(marked.map((m) => m.sourceId));
  return legacy.find((t) => !ids.has(t.id));
}

export async function markAction(tx: Tx, id: number, period: string, decision: string) {
  const data = { ...scope, sourceId: id, targetId: id, relation: key(period, decision) };
  if (!(await tx.entityLink.findFirst({ where: data }))) await tx.entityLink.create({ data });
}

// Only decorate the interactive report. Saving an archive needs task IDs alone.
export async function actionSteps(tx: Tx, period: string) {
  const actions = await reportActions(tx, period);
  const projects = [...new Set(actions.flatMap(t => t.project ? [t.project.id] : []))];
  const steps = projects.length ? await tx.entityLink.findMany({
    where: { ...nextTaskLink, sourceId: { in: projects } },
    select: { sourceId: true, targetId: true },
    orderBy: { id: "asc" },
  }) : [];
  const next = new Map(steps.map(s => [s.sourceId, s.targetId]));
  const tasks = steps.length ? await tx.task.findMany({
    where: { id: { in: [...next.values()] } },
    select: { id: true, title: true, projectId: true },
  }) : [];
  const titles = new Map(tasks.map(t => [t.id, t]));
  return actions.map(t => {
    const id = t.project && next.get(t.project.id);
    const task = id ? titles.get(id) : undefined;
    return { ...t, next: id ? { id, title: task && task.projectId === t.project?.id ? task.title : "原任务已变动" } : null };
  });
}

import { ConflictException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { z } from "zod";

type Tx = Prisma.TransactionClient;
const prefix = (id: number) => "learning/" + id + "/";
export const question = z.object({
  text: z.string().trim().min(1).max(1200),
  taskTitle: z.string(),
  projectId: z.number().int().positive().nullable(),
  goal: z
    .object({ id: z.number().int().positive(), title: z.string(), version: z.number().int().positive() })
    .nullable(),
});

async function context(tx: Tx, id: number) {
  const task = await tx.task.findUniqueOrThrow({
    where: { id },
    select: { title: true, projectId: true, project: { select: { name: true } } },
  });
  const pid = task.projectId;
  if (!pid) return { task, goals: [] };
  const links = await tx.entityLink.findMany({
    where: {
      relation: "related",
      OR: [
        { sourceType: "project", sourceId: pid, targetType: "goal" },
        { sourceType: "goal", targetType: "project", targetId: pid },
      ],
    },
  });
  const ids = links.map((l) => (l.sourceType === "goal" ? l.sourceId : l.targetId));
  const active = await tx.goal.findMany({
    where: { id: { in: ids }, stage: "active" },
    select: { id: true, title: true },
    orderBy: { id: "asc" },
  });
  const events = await tx.entityLink.findMany({
    where: { sourceType: "goal", targetType: "note", sourceId: { in: ids }, relation: { startsWith: "outcome_" } },
    orderBy: { id: "desc" },
    select: { id: true, relation: true, sourceId: true },
  });
  const goals = active.flatMap((g) => {
    const latest = events.find((e) => e.sourceId === g.id);
    return latest && events.some((e) => e.sourceId === g.id && e.relation === "outcome_plan")
      ? [{ ...g, version: latest.id }]
      : [];
  });
  return { task, goals };
}

export async function learning(tx: Tx, id: number) {
  const { task, goals } = await context(tx, id);
  const rows = await tx.note.findMany({
    where: { reportKey: { startsWith: prefix(id) } },
    select: { id: true, body: true, createdAt: true },
    orderBy: { id: "desc" },
  });
  const solutions = await tx.entityLink.findMany({
    where: {
      sourceType: "note",
      targetType: "note",
      relation: "outcome_resolves",
      targetId: { in: rows.map((r) => r.id) },
    },
    select: { targetId: true },
  });
  const resolved = new Set(solutions.map((s) => s.targetId));
  const origin=await tx.entityLink.findFirst({where:{sourceType:"note",targetType:"task",targetId:id,relation:{startsWith:"learning_schedule/"}},select:{sourceId:true}});
  const action=origin&&await tx.entityLink.findFirst({where:{sourceType:"note",targetType:"task",targetId:id,relation:"verdict_action"},select:{sourceId:true}});
  return { task, goals, verdictId:action?.sourceId, questionId:origin?.sourceId, rows: rows.map((r) => ({ ...r, resolved: resolved.has(r.id) })) };
}

export async function ask(tx: Tx, id: number, input: z.infer<typeof question>) {
  const { goal, text, taskTitle, projectId } = input;
  const reportKey =
    prefix(id) +
    createHash("sha256")
      .update(JSON.stringify([taskTitle, projectId, goal?.id, text]))
      .digest("hex");
  const prior = await tx.note.findUnique({ where: { reportKey }, select: { id: true } });
  if (prior) return prior;
  const { task, goals } = await context(tx, id);
  if (
    task.title !== taskTitle ||
    task.projectId !== projectId ||
    (goal && !goals.some((g) => g.id === goal.id && g.title === goal.title && g.version === goal.version))
  )
    throw new ConflictException("任务或成果已变化，请核对后再记录");
  const body = [
    text,
    "任务 #" + id + " · " + task.title,
    task.project && "项目 #" + projectId + " · " + task.project.name,
    goal && "KR #" + goal.id + " · " + goal.title,
  ]
    .filter(Boolean)
    .join("\n\n");
  const note = await tx.note.create({
    data: {
      title: ("学习问题 · " + text).slice(0, 120),
      body,
      inbox: false,
      reportKey,
      tags: goal ? "学习问题,目标记录,卡点" : "学习问题",
    },
    select: { id: true },
  });
  await tx.entityLink.createMany({
    data: [
      { sourceType: "note", sourceId: note.id, targetType: "task", targetId: id, relation: "learning_task" },
      ...(projectId
        ? [
            {
              sourceType: "note",
              sourceId: note.id,
              targetType: "project",
              targetId: projectId,
              relation: "learning_project",
            },
          ]
        : []),
      ...(goal
        ? [
            {
              sourceType: "goal",
              sourceId: goal.id,
              targetType: "note",
              targetId: note.id,
              relation: "outcome_obstacle",
            },
          ]
        : []),
    ],
  });
  return note;
}

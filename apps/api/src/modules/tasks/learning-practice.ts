import { scheduled } from "./learning-schedule";
import { ConflictException, NotFoundException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { z } from "zod";
import { addRecord } from "../goals/outcomes";

type Tx = Prisma.TransactionClient;
const labels = { attempt: "尝试", feedback: "反馈", resolution: "解决办法" };
const prefix = (id: number) => "learning-step/" + id + "/";
export const practiceInput = z.object({
  kind: z.enum(["attempt", "feedback", "resolution"]),
  text: z.string().trim().min(1).max(1500),
  expected: z.string().length(64),
  assessment: z.enum(["independent", "assisted", "blocked"]).optional(),
  task: z
    .object({
      id: z.number().int().positive(),
      title: z.string(),
      dueDay: z.string().nullable(),
      project: z.object({ id: z.number().int().positive(), name: z.string() }).nullable(),
    })
    .optional(),
});
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

const outcomes = { independent: "独立完成", assisted: "借助帮助完成", blocked: "仍未完成" };
export function attemptMetadata(key: string | null) {
  const [, , kind, , result, task, project] = key?.split("/") ?? [];
  if (kind !== "attempt" || !result || !Object.prototype.hasOwnProperty.call(outcomes, result)) return {};
  return { assessment: result, taskId: Number(task) || null, projectId: Number(project) || null };
}

export async function practice(tx: Tx, id: number) {
  const question = await tx.note.findUnique({
    where: { id },
    select: { reportKey: true, updatedAt: true, body: true, title:true,createdAt:true },
  });
  if (!question?.reportKey?.startsWith("learning/")) throw new NotFoundException("找不到原学习问题");
  const goalLink = await tx.entityLink.findFirst({
    where: { sourceType: "goal", targetType: "note", targetId: id, relation: "outcome_obstacle" },
  });
  const goal = goalLink
    ? await tx.goal.findUnique({
        where: { id: goalLink.sourceId },
        select: { id: true, title: true, stage: true },
      })
    : null;
  const latest = goal
    ? await tx.entityLink.findFirst({
        where: { sourceType: "goal", sourceId: goal.id, targetType: "note", relation: { startsWith: "outcome_" } },
        orderBy: { id: "desc" },
        select: { id: true },
      })
    : null;
  const solutions = await tx.entityLink.findMany({
    where: { sourceType: "note", targetType: "note", targetId: id, relation: "outcome_resolves" },
    select: { sourceId: true },
  });
  const solved = new Set(solutions.map((l) => l.sourceId));
  const notes = await tx.note.findMany({
    where: { OR: [{ reportKey: { startsWith: prefix(id) } }, { id: { in: [...solved] } }] },
    select: { id: true, reportKey: true, body: true, createdAt: true },
    orderBy: { id: "asc" },
  });
  const rows = notes.map(({ reportKey, ...n }) => ({
    ...n,
    ...attemptMetadata(reportKey),
    kind: solved.has(n.id) ? "resolution" : reportKey?.split("/")[2],
  }));
  const resolved = solved.size > 0 || rows.some((r) => r.kind === "resolution");
  const expected = digest([id, question.updatedAt, rows.map((r) => r.id), resolved, goal, latest]);
  return {
    rows,
    expected,
    resolved,
    goal,
    canResolve: !resolved && (!goalLink || (!!goal && goal.stage !== "archived")),
    question,
    latest,
  };
}

export async function recordPractice(tx: Tx, id: number, input: z.infer<typeof practiceInput>) {
  const { kind, text } = input;
  const { task, assessment } = input;
  if ((kind !== "attempt" && (task || assessment)) || (task && !assessment))
    throw new ConflictException("请为实践任务选择实际尝试结果");
  const suffix = assessment ? "/" + [assessment, task?.id ?? 0, task?.project?.id ?? 0].join("/") : "";
  const reportKey = prefix(id) + kind + "/" + digest(input) + suffix;
  const prior = await tx.note.findUnique({ where: { reportKey }, select: { id: true } });
  if (prior) return prior;
  const state = await practice(tx, id);
  if (state.expected !== input.expected) throw new ConflictException("学习记录或成果已变化，请核对最新记录");
  if (kind === "feedback" && !state.rows.some((r) => r.kind === "attempt"))
    throw new ConflictException("请先记录一次尝试");
  if (kind === "resolution") {
    if (!state.canResolve) throw new ConflictException("卡点已解决或目标已归档");
    if (state.goal && state.latest) {
      const { noteId } = await addRecord(tx, state.goal.id, {
        kind,
        text,
        proofId: id,
        proofVersion: state.question.updatedAt.toISOString(),
        version: state.latest.id,
      });
      return tx.note.update({ where: { id: noteId }, data: { reportKey }, select: { id: true } });
    }
  }
  const details: string[] = [];
  if (assessment) details.push("自评 · " + outcomes[assessment]);
  if (task) {
    const actual = (await scheduled(tx, id)).find((t) => t.id === task.id);
    if (
      !actual ||
      actual.title !== task.title ||
      actual.dueDay !== task.dueDay ||
      actual.project?.id !== task.project?.id ||
      actual.project?.name !== task.project?.name
    )
      throw new ConflictException("实践任务或项目已变化，请核对安排后再保存");
    details.push(
      "任务 #" + actual.id + " · " + actual.title + " · " + (actual.dueDay ?? "未排期"),
      actual.project ? "项目 #" + actual.project.id + " · " + actual.project.name : "独立任务",
    );
  }
  const note = await tx.note.create({
    data: {
      reportKey,
      title: (labels[kind] + " · " + state.question.body.split("\n")[0]).slice(0, 120),
      tags: "学习实践," + labels[kind],
      inbox: false,
      body: details.length ? text + "\n\n" + details.join("\n") : text,
    },
    select: { id: true },
  });
  await tx.entityLink.create({
    data: {
      sourceType: "note",
      sourceId: note.id,
      targetType: "note",
      targetId: id,
      relation: kind === "resolution" ? "outcome_resolves" : "learning_" + kind,
    },
  });
  if (task)
    await tx.entityLink.create({
      data: {
        sourceType: "note",
        sourceId: note.id,
        targetType: "task",
        targetId: task.id,
        relation: "learning_evidence",
      },
    });
  return note;
}

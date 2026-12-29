import { BadRequestException, ConflictException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { z } from "zod";

type Tx = Prisma.TransactionClient;
export const definition = z.object({
  baseline: z.string().trim().min(1, "请写下当前情况").max(500),
  standard: z.string().trim().min(1, "请写下成功标准").max(500),
  minutes: z.number().int().min(1).max(10080),
});
export const record = z.object({
  kind: z.enum(["work", "feedback", "obstacle", "resolution", "confirm"]),
  text: z.string().trim().min(1).max(2000),
  version: z.number().int().positive(),
  proofVersion: z.string().datetime().optional(),
  proofId: z.number().int().positive().optional(),
  projectId: z.number().int().positive().optional(),
});
const labels = {
  plan: "成果标准",
  work: "作品",
  feedback: "反馈",
  obstacle: "卡点",
  resolution: "解决办法",
  confirm: "达成确认",
};
type Kind = keyof typeof labels;
const relation = (kind: Kind) => "outcome_" + kind;
const scope = { sourceType: "goal", targetType: "note" };
export async function outcomeIds(tx: Tx) {
  const links = await tx.entityLink.findMany({
    where: { ...scope, relation: relation("plan") },
    select: { sourceId: true },
  });
  return new Set(links.map((l) => l.sourceId));
}
export async function isOutcome(tx: Tx, id: number) {
  return !!(await tx.entityLink.findFirst({ where: { ...scope, sourceId: id, relation: relation("plan") } }));
}
export async function history(tx: Tx, id: number) {
  const links = await tx.entityLink.findMany({
    where: { ...scope, sourceId: id, relation: { in: Object.keys(labels).map((k) => "outcome_" + k) } },
    orderBy: { id: "desc" },
  });
  const notes = await tx.note.findMany({
    where: { id: { in: links.map((l) => l.targetId) } },
    select: { id: true, body: true, createdAt: true, updatedAt: true },
  });
  const solutions = links.filter((l) => l.relation === "outcome_resolution").map((l) => l.targetId);
  const resolved = new Set(
    solutions.length
      ? (
          await tx.entityLink.findMany({
            where: {
              sourceType: "note",
              targetType: "note",
              relation: "outcome_resolves",
              sourceId: { in: solutions },
            },
            select: { targetId: true },
          })
        ).map((l) => l.targetId)
      : [],
  );
  const byId = new Map(notes.map((n) => [n.id, n]));
  return links.map((l) => {
    const n = byId.get(l.targetId);
    if (!n) throw new ConflictException("缺少原始记录，请核对备份");
    return { ...n, resolved: resolved.has(n.id), kind: l.relation.slice(8) as Kind, version: l.id };
  });
}
async function append(tx: Tx, goal: { id: number; title: string }, kind: Kind, body: string, projectId?: number) {
  const note = await tx.note.create({
    data: {
      title: (labels[kind] + " · " + goal.title).slice(0, 120),
      body,
      tags: "目标记录," + labels[kind],
      inbox: false,
    },
  });
  await tx.entityLink.create({
    data: { ...scope, sourceId: goal.id, targetId: note.id, relation: relation(kind) },
  });
  if (projectId)
    await tx.entityLink.create({
      data: { sourceType: "note", sourceId: note.id, targetType: "project", targetId: projectId },
    });
  return note.id;
}
export async function define(
  tx: Tx,
  goal: { id: number; title: string; deadline: string | null },
  input: z.infer<typeof definition>,
  projectId?: number,
) {
  const body = [
    "当前情况",
    input.baseline,
    "成功标准",
    input.standard,
    "每周投入 " + input.minutes + " 分钟",
    "截止日 " + (goal.deadline ?? "未设定"),
  ].join("\n\n");
  await append(tx, goal, "plan", body, projectId);
}
export async function addRecord(tx: Tx, id: number, dto: z.infer<typeof record>) {
  const goal = await tx.goal.findUniqueOrThrow({ where: { id } });
  const records = await history(tx, id);
  if (
    (goal.stage !== "active" && !(goal.stage === "done" && dto.kind === "resolution")) ||
    records[0]?.version !== dto.version
  )
    throw new ConflictException("记录已变化，请重新核对");
  const plan = records.find((r) => r.kind === "plan");
  if (!plan) throw new BadRequestException("请先定义成功标准");
  if (
    dto.projectId &&
    !(await tx.entityLink.findFirst({
      where: {
        relation: "related",
        OR: [
          { sourceType: "goal", sourceId: id, targetType: "project", targetId: dto.projectId },
          { sourceType: "project", sourceId: dto.projectId, targetType: "goal", targetId: id },
        ],
      },
    }))
  )
    throw new ConflictException("项目关联已变动");
  let body = dto.text;
  if (dto.kind === "resolution") {
    const blocker = records.find((r) => r.kind === "obstacle" && r.id === dto.proofId);
    if (!blocker) throw new BadRequestException("请选择本目标的卡点");
    if (blocker.resolved || blocker.updatedAt.toISOString() !== dto.proofVersion)
      throw new ConflictException("卡点已解决或已变化，请重新核对");
    const noteId = await append(tx, goal, dto.kind, dto.text + "\n\n原卡点\n" + blocker.body, dto.projectId);
    await tx.entityLink.create({
      data: {
        sourceType: "note",
        sourceId: noteId,
        targetType: "note",
        targetId: blocker.id,
        relation: "outcome_resolves",
      },
    });
    return { noteId };
  }
  if (dto.kind === "confirm") {
    const proof = records.find((r) => r.id === dto.proofId && (r.kind === "work" || r.kind === "feedback"));
    if (!proof) throw new BadRequestException("请选取本目标的作品或反馈");
    if (dto.proofVersion !== proof.updatedAt.toISOString()) throw new ConflictException("证据已变化，请重新核对");
    body = [plan.body, "确认依据", proof.body, "我的判断", dto.text].join("\n\n");
    await tx.goal.update({
      where: { id },
      data: { stage: "done", doneAt: new Date(), progressValue: goal.targetValue },
    });
    await tx.goalProgress.create({
      data: {
        goalId: id,
        delta: goal.targetValue - goal.progressValue,
        valueAfter: goal.targetValue,
        source: "confirm",
      },
    });
  }
  return { noteId: await append(tx, goal, dto.kind, body, dto.projectId) };
}

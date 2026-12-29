import { ConflictException, NotFoundException } from "@nestjs/common";
import { isRealDay, localDay } from "@lifeos/shared";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { z } from "zod";

type Tx = Prisma.TransactionClient;
export const scheduleInput = z.object({
  kind: z.enum(["复述", "练习", "交付", "重启", "求助"]),
  verdictId: z.number().int().positive().optional(),
  title: z.string().trim().min(1).max(190),
  dueDay: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(isRealDay),
  project: z.object({ id: z.number().int().positive(), name: z.string() }).nullable(),
});
const scope = { sourceType: "note", targetType: "task" };
const prefix = "learning_schedule/";
const select = {
  id: true,
  title: true,
  dueDay: true,
  doneAt: true,
  project: { select: { id: true, name: true } },
} as const;
async function requireQuestion(tx: Tx, id: number) {
  const n = await tx.note.findUnique({ where: { id }, select: { reportKey: true, body: true } });
  if (!n?.reportKey?.startsWith("learning/")) throw new NotFoundException("找不到原学习问题");
  return n;
}
export async function scheduled(tx: Tx, id: number) {
  await requireQuestion(tx, id);
  const links = await tx.entityLink.findMany({
    where: { ...scope, sourceId: id, relation: { startsWith: prefix } },
    select: { targetId: true },
  });
  const tasks = await tx.task.findMany({
    where: { id: { in: links.map((l) => l.targetId) } },
    select,
    orderBy: [{ dueDay: "asc" }, { id: "asc" }],
  });
  const actions = await tx.entityLink.findMany({
    where: { ...scope, relation: "verdict_action", targetId: { in: tasks.map((t) => t.id) } },
    select: { targetId: true, sourceId: true },
  });
  const sources = new Map(actions.map((e) => [e.targetId, e.sourceId]));
  return tasks.map((t) => ({ ...t, verdictId: sources.get(t.id) }));
}
async function checkOrigin(tx: Tx, question: number, verdictId: number) {
  const result = await tx.note.findUnique({ where: { id: verdictId }, select: { reportKey: true, title: true } });
  const trialId = Number(result?.reportKey?.split("/")[1]);
  if (!result?.reportKey?.startsWith("trial-result/") || !Number.isSafeInteger(trialId))
    throw new ConflictException("找不到验证结论");
  const trial = await tx.note.findUnique({ where: { id: trialId }, select: { reportKey: true } });
  if (!trial?.reportKey?.startsWith("trial/" + question + "/"))
    throw new ConflictException("结论与学习问题不匹配");
  const latest = await tx.note.findFirst({
    where: { reportKey: { startsWith: "trial-result/" + trialId + "/" } },
    orderBy: { id: "desc" },
    select: { id: true },
  });
  if (latest?.id !== verdictId) throw new ConflictException("已有更新的验证结论，请先核对");
  return "验证结论 #" + verdictId + " · " + result.title + "\n";
}
export async function schedulePractice(tx: Tx, id: number, input: z.infer<typeof scheduleInput>) {
  const question = await requireQuestion(tx, id);
  const { project, kind, title, dueDay } = input;
  const relation =
    prefix +
    createHash("sha256")
      .update(JSON.stringify([kind, title, dueDay, project?.id]))
      .digest("hex");
  const prior = await tx.entityLink.findFirst({ where: { ...scope, sourceId: id, relation } });
  if (prior) {
    const task = await tx.task.findUnique({ where: { id: prior.targetId }, select });
    if (!task) throw new ConflictException("原安排已移除，请核对回收站");
    if (
      input.verdictId &&
      !(await tx.entityLink.findFirst({
        where: { ...scope, sourceId: input.verdictId, targetId: task.id, relation: "verdict_action" },
      }))
    )
      throw new ConflictException("同一问题已有相同安排，请查看已有任务或调整行动内容");
    return { task, existing: true };
  }
  const origin = input.verdictId ? await checkOrigin(tx, id, input.verdictId) : "";
  if (dueDay < localDay()) throw new ConflictException("请选择今天或之后的日期");
  if (
    project &&
    !(await tx.project.findFirst({
      where: { id: project.id, name: project.name, status: { in: ["idea", "active"] } },
    }))
  )
    throw new ConflictException("项目已变化，请重新选择");
  const task = await tx.task.create({
    data: {
      title: kind + " · " + title,
      dueDay,
      projectId: project?.id ?? null,
      notes: (origin + "学习问题 #" + id + "\n" + question.body).slice(0, 2000),
    },
    select,
  });
  await tx.entityLink.create({ data: { ...scope, relation, sourceId: id, targetId: task.id } });
  if (input.verdictId)
    await tx.entityLink.create({
      data: { ...scope, sourceId: input.verdictId, targetId: task.id, relation: "verdict_action" },
    });
  return { task, existing: false };
}

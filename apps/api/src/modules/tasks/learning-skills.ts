import { ConflictException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { attemptMetadata } from "./learning-practice";

type Tx = Prisma.TransactionClient;
const scope = { sourceType: "note", targetType: "note", relation: "learning_skill" };
const tagged = (tags: string | null) => tags?.split(/[,，]/).some((t) => t.trim() === "能力方向") ?? false;
export const skillInput = z.object({
  skill: z.number().int().positive(),
  title: z.string(),
  removeLink: z.number().int().positive().optional(),
});

export async function changeSkill(tx: Tx, id: number, input: z.infer<typeof skillInput>) {
  const question = await tx.note.findUnique({ where: { id }, select: { reportKey: true } });
  const skill = await tx.note.findUnique({
    where: { id: input.skill },
    select: { title: true, tags: true, reportKey: true },
  });
  if (
    !question?.reportKey?.startsWith("learning/") ||
    !skill ||
    skill.reportKey !== null ||
    skill.title !== input.title
  )
    throw new ConflictException("问题或能力方向已变化，请重新核对");
  const edge = { ...scope, sourceId: id, targetId: input.skill };
  if (input.removeLink) {
    await tx.entityLink.deleteMany({ where: { ...edge, id: input.removeLink } });
  } else {
    if (!tagged(skill.tags)) throw new ConflictException("该笔记已移除能力方向标签");
    if (!(await tx.entityLink.findFirst({ where: edge }))) await tx.entityLink.create({ data: edge });
  }
  return { ok: true };
}

export async function skillIndex(tx: Tx) {
  const edges = await tx.entityLink.findMany({
    where: scope,
    select: { sourceId: true, targetId: true, id: true },
  });
  const notes = await tx.note.findMany({
    where: {
      reportKey: null,
      OR: [{ tags: { contains: "能力方向" } }, { id: { in: edges.map((e) => e.targetId) } }],
    },
    select: { id: true, title: true, tags: true },
    orderBy: { id: "desc" },
  });
  const linked = new Set(edges.map((e) => e.targetId));
  const skills = notes
    .filter((n) => tagged(n.tags) || linked.has(n.id))
    .map((n) => ({ id: n.id, title: n.title, active: tagged(n.tags) }));
  const valid = new Set(skills.map((s) => s.id));
  const questions = await tx.note.findMany({
    where: { reportKey: { startsWith: "learning/" } },
    select: { id: true, title: true },
    orderBy: { id: "desc" },
  });
  const work = await tx.note.findMany({
    where: { reportKey: { startsWith: "learning-step/", contains: "/attempt/" } },
    select: { id: true, reportKey: true, createdAt: true },
    orderBy: { id: "desc" },
  });
  const projects = await tx.entityLink.findMany({
    where: { sourceType: "note", targetType: "project", relation: "learning_project" },
    select: { sourceId: true, targetId: true },
  });
  const origin = new Map(projects.map((e) => [e.sourceId, e.targetId]));
  const names = await tx.project.findMany({
    where: { id: { in: projects.map((e) => e.targetId) } },
    select: { id: true, name: true },
  });
  const byProject = new Map(names.map((p) => [p.id, p.name]));
  const attempts = new Map<
    number,
    { id: number; createdAt: Date; assessment?: string; projectId?: number | null }[]
  >();
  for (const item of work) {
    const q = Number(item.reportKey!.split("/")[1]);
    const list = attempts.get(q) ?? [];
    list.push({ id: item.id, createdAt: item.createdAt, ...attemptMetadata(item.reportKey) });
    attempts.set(q, list);
  }
  const memberships = new Map<number, { skill: number; link: number }[]>();
  for (const edge of edges) {
    if (!valid.has(edge.targetId)) continue;
    const list = memberships.get(edge.sourceId) ?? [];
    list.push({ skill: edge.targetId, link: edge.id });
    memberships.set(edge.sourceId, list);
  }
  return {
    skills,
    questions: questions.map((q) => {
      const pid = origin.get(q.id);
      return {
        ...q,
        project: pid ? { id: pid, name: byProject.get(pid) ?? "原项目" } : null,
        links: memberships.get(q.id) ?? [],
        attempts: attempts.get(q.id) ?? [],
      };
    }),
  };
}

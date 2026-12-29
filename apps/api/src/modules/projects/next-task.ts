import type { PrismaService } from "../../prisma/prisma.service";
import { activeBlockers } from "../tasks/dependencies";

export const nextTaskLink = { sourceType: "project", targetType: "task", relation: "next_action" };

// Keep a completed selection until the user chooses its successor.
export async function activeProjectSteps(db: PrismaService) {
  const links = await db.entityLink.findMany({
    where: nextTaskLink,
    orderBy: { id: "desc" },
    select: { sourceId: true, targetId: true },
  });
  const projects = await db.project.findMany({
    where: { status: { in: ["active", "idea"] } },
    take: 6 + links.length,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, name: true, status: true, nextAction: true },
  });
  if (!links.length) return projects.slice(0, 6);
  const [tasks, goalLinks] = await Promise.all([
    db.task.findMany({
      where: { id: { in: links.map((l) => l.targetId) } },
      select: {
        id: true,
        title: true,
        doneAt: true,
        startMinute: true,
        endMinute: true,
        projectId: true,
      },
    }),
    db.entityLink.findMany({
      where: {
        sourceType: "goal",
        targetType: "project",
        targetId: { in: links.map((l) => l.sourceId) },
        relation: "related",
      },
      select: { sourceId: true, targetId: true },
    }),
  ]);
  const goals = await db.goal.findMany({
    where: { id: { in: goalLinks.map((l) => l.sourceId) }, stage: "active" },
    select: { id: true, title: true },
  });
  const lookup = new Map(goals.map((g) => [g.id, g]));
  const grouped = new Map<number, typeof goals>();
  for (const edge of goalLinks) {
    const goal = lookup.get(edge.sourceId);
    if (goal) grouped.set(edge.targetId, [...(grouped.get(edge.targetId) ?? []), goal]);
  }
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const blockers = await activeBlockers(db, tasks.filter(task => !task.doneAt).map(task => task.id));
  const byProject = new Map(projects.map((p) => [p.id, p]));
  const chosen = links.flatMap((link) => {
    const p = byProject.get(link.sourceId);
    if (!p) return [];
    byProject.delete(p.id);
    const t = byId.get(link.targetId);
    return [
      {
        ...p,
        goals: grouped.get(p.id) ?? [],
        nextTask:
          t?.projectId === p.id
            ? {
                id: t.id,
                title: t.title,
                startMinute: t.startMinute,
                endMinute: t.endMinute,
                doneAt: t.doneAt,
                blocked: Boolean(blockers.get(t.id)?.length),
              }
            : null,
      },
    ];
  });
  return [...chosen, ...Array.from(byProject.values()).slice(0, Math.max(0, 6 - chosen.length))];
}

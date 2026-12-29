import type { PrismaService } from "../../prisma/prisma.service";

// Use the same note dates as the timeline. A focus note belongs to its start date.
export async function resultReview(db: PrismaService, periodNotes: number[], end: Date) {
  const current = end >= new Date();
  const candidates = await db.entityLink.findMany({
    where: {
      sourceType: "goal",
      targetType: "note",
      OR: [
        { relation: { in: ["outcome_plan", "outcome_obstacle"] }, createdAt: { lte: end } },
        {
          targetId: { in: periodNotes },
          relation: { in: ["outcome_work", "outcome_feedback", "outcome_resolution", "outcome_confirm"] },
        },
      ],
    },
    select: { sourceId: true, targetId: true, relation: true },
    orderBy: { id: "desc" },
  });
  const inPeriod = new Set(periodNotes);
  const blockers = candidates.filter((l) => l.relation === "outcome_obstacle").map((l) => l.targetId);
  const solutions = blockers.length
    ? await db.entityLink.findMany({
        where: {
          sourceType: "note",
          targetType: "note",
          relation: "outcome_resolves",
          targetId: { in: blockers },
          createdAt: { lte: end },
        },
        select: { targetId: true, sourceId: true },
      })
    : [];
  const resolved = new Map(solutions.map((s) => [s.targetId, s.sourceId]));
  // Keep earlier blockers until resolved. Never apply a later solution to a prior period.
  const links = candidates.filter(
    (l) =>
      l.relation !== "outcome_obstacle" ||
      !resolved.has(l.targetId) ||
      inPeriod.has(l.targetId) ||
      inPeriod.has(resolved.get(l.targetId)!),
  );
  const touched = new Set(
    links.filter((l) => inPeriod.has(l.targetId) || l.relation === "outcome_obstacle").map((l) => l.sourceId),
  );
  const plans = links.filter((l) => l.relation === "outcome_plan" && (current || touched.has(l.sourceId)));
  if (!plans.length) return [];
  const goals = await db.goal.findMany({
    where: { id: { in: plans.map((l) => l.sourceId) } },
    select: { id: true, title: true, stage: true },
  });
  const visible = new Map(
    goals.filter((g) => touched.has(g.id) || (current && g.stage === "active")).map((g) => [g.id, g]),
  );
  if (!visible.size) return [];
  const [notes, edges] = await Promise.all([
    db.note.findMany({
      where: { id: { in: links.filter((l) => visible.has(l.sourceId)).map((l) => l.targetId) } },
      select: { id: true, body: true, tags: true },
    }),
    db.entityLink.findMany({
      where: {
        relation: "related",
        OR: [
          { sourceType: "project", targetType: "goal", targetId: { in: [...visible.keys()] } },
          { targetType: "project", sourceType: "goal", sourceId: { in: [...visible.keys()] } },
        ],
      },
      select: { sourceType: true, sourceId: true, targetId: true },
    }),
  ]);
  const projects = await db.project.findMany({
    where: { id: { in: edges.map((e) => (e.sourceType === "project" ? e.sourceId : e.targetId)) } },
    select: { id: true, name: true },
  });
  const byId = new Map(notes.map((n) => [n.id, n]));
  const grouped = new Map<
    number,
    { id: number; kind: string; text: string; resolved: boolean; carried: boolean }[]
  >();
  for (const link of links) {
    const n = byId.get(link.targetId);
    if (!n || link.relation === "outcome_plan") continue;
    const body = n.tags === "专注记录" ? n.body.replace(/^开始时间 [^\n]*\n专注时长 [^\n]*\n*/, "") : n.body;
    const rows = grouped.get(link.sourceId) ?? [];
    rows.push({
      id: n.id,
      kind: link.relation.slice(8),
      resolved: resolved.has(n.id),
      carried: !inPeriod.has(n.id),
      text:
        link.relation === "outcome_confirm" ? "已确认达成" : body.slice(0, 180) + (body.length > 180 ? "…" : ""),
    });
    grouped.set(link.sourceId, rows);
  }
  const projectIds = new Map<number, Set<number>>();
  for (const e of edges) {
    const [goal, project] = e.sourceType === "goal" ? [e.sourceId, e.targetId] : [e.targetId, e.sourceId];
    if (!projectIds.has(goal)) projectIds.set(goal, new Set());
    projectIds.get(goal)!.add(project);
  }
  return plans.flatMap((p) => {
    const goal = visible.get(p.sourceId),
      plan = byId.get(p.targetId);
    if (!goal || !plan) return [];
    return [
      {
        id: goal.id,
        title: goal.title,
        archived: goal.stage === "archived",
        plan: plan.body,
        records: grouped.get(goal.id) ?? [],
        projects: projects.filter((project) => projectIds.get(goal.id)?.has(project.id)),
      },
    ];
  });
}

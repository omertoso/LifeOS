import {focusAreas} from "./focus-areas";
import { quarterEvidence } from "./quarter-evidence";
import { PrismaService } from "../../prisma/prisma.service";
import { resultReview } from "./result-review";
import { areaState, focusHeader } from "../notes/metadata";

type Event = {
  kind: "task" | "goal" | "note" | "focus";
  at: Date;
  title: string;
  route: string;
  seconds?: number;
  measurement?: { value: number; currentTarget: number; unit: string | null };
};
export async function timeline(db: PrismaService, gte: Date, lte: Date, quarterly = false) {
  const range = { gte, lte };
  const [tasks, updates, notes, headers] = await Promise.all([
    db.task.findMany({ where: { doneAt: range }, select: { id: true, title: true, projectId: true, doneAt: true } }),
    db.goalProgress.findMany({
      where: { createdAt: range },
      select: { createdAt: true, goalId: true, delta: true, valueAfter: true,
        goal: { select: { title: true, targetValue: true, unit: true } } },
    }),
    db.note.findMany({
      where: { createdAt: range, reportKey: null },
      select: { id: true, title: true, createdAt: true },
    }),
    // Sessions are filed on their start date even when the note is saved much later.
    db.$queryRaw<
      { id: number; title: string; tags: string; header: string }[]
    >`SELECT id,title,tags,substr(body,1,128) AS header FROM "Note" WHERE reportKey IS NULL AND tags LIKE '%专注记录%' AND body LIKE '开始时间 %'`,
  ]);
  const events: Event[] = [];
  for (const t of tasks)
    if (t.doneAt) events.push({ kind: "task", at: t.doneAt, title: t.title, route: "/tasks?focusTask=" + t.id });
  for (const g of updates)
    events.push({
      kind: "goal",
      at: g.createdAt,
      title: g.goal.title + " " + (g.delta > 0 ? "+" : "") + g.delta,
      route: "/goals?focus=" + g.goalId,
      measurement: { value: g.valueAfter, currentTarget: g.goal.targetValue, unit: g.goal.unit },
    });
  const valid = new Set<number>(),
    sessions = new Map<number, number>();
  for (const h of headers) {
    if (areaState(h.tags) || !h.tags.split(/[,，]/).some((t) => t.trim() === "专注记录")) continue;
    const parsed = focusHeader(h.header);
    if (!parsed) continue;
    valid.add(h.id);
    const at = new Date(parsed.started);
    if (at < gte || at > lte || at > new Date()) continue;
    sessions.set(h.id, parsed.seconds);
    events.push({ kind: "focus", at, title: h.title, route: "/notes?note=" + h.id, seconds: parsed.seconds });
  }
  for (const n of notes)
    if (!valid.has(n.id))
      events.push({ kind: "note", at: n.createdAt, title: n.title, route: "/notes?note=" + n.id });
  const [results, areas, projects, quarter] = await Promise.all([
    resultReview(db, [...notes.filter(n=>!valid.has(n.id)).map(n=>n.id), ...sessions.keys()], lte),
    allocate(db, sessions),
    projectActivity(db, tasks, updates),
    quarterly ? quarterEvidence(db,gte,lte,sessions,valid) : undefined,
  ]);
  return {
    events: events.sort((a, b) => b.at.getTime() - a.at.getTime()),
    seconds: [...sessions.values()].reduce((s, n) => s + n, 0),
    areas,
    projects,
    results,
    quarter,
  };
}

// Resolve both directions, assigning each session to one bucket even when multiple paths exist.
async function allocate(db: PrismaService, sessions: Map<number, number>) {
  if (!sessions.size) return [];
  const {areas,assignments}=await focusAreas(db,sessions);
  const totals = new Map<number, number>();
  for (const [id, seconds] of sessions) {
    const key=assignments.get(id)??0;
    totals.set(key, (totals.get(key) ?? 0) + seconds);
  }
  return [...totals]
    .map(([id, seconds]) => ({ id, title: id === -1 ? "跨领域共享" : (areas.get(id) ?? "未归入领域"), seconds }))
    .sort((a, b) => b.seconds - a.seconds);
}

// A shared KR belongs in each linked project, but never feeds back into report totals.
async function projectActivity(
  db: PrismaService,
  tasks: { id: number; title: string; projectId: number | null }[],
  updates: { goalId: number; delta: number; goal: { title: string } }[],
) {
  const changes = new Map<number, { id: number; title: string; delta: number }>();
  for (const { goalId: id, delta, goal } of updates)
    changes.set(id, { id, title: goal.title, delta: (changes.get(id)?.delta ?? 0) + delta });

  const ids = [...changes.keys()];
  const links = ids.length ? await db.entityLink.findMany({
    where: { relation: "related", OR: [
      { sourceType: "goal", targetType: "project", sourceId: { in: ids } },
      { targetType: "goal", sourceType: "project", targetId: { in: ids } },
    ] },
    select: { sourceType: true, sourceId: true, targetId: true },
  }) : [];
  const delivered = new Map<number, { id: number; title: string }[]>();
  for (const { projectId, id, title } of tasks) {
    if (!projectId) continue;
    if (!delivered.has(projectId)) delivered.set(projectId, []);
    delivered.get(projectId)!.push({ id, title });
  }
  const related = new Map<number, Set<number>>();
  for (const edge of links) {
    const [project, goal] = edge.sourceType === "goal"
      ? [edge.targetId, edge.sourceId] : [edge.sourceId, edge.targetId];
    if (!related.has(project)) related.set(project, new Set());
    related.get(project)!.add(goal);
  }
  const touched = [...new Set([...delivered.keys(), ...related.keys()])];
  if (!touched.length) return [];
  const projects = await db.project.findMany({
    where: { id: { in: touched } }, select: { id: true, name: true }, orderBy: { id: "asc" },
  });
  return projects.map(p => ({
    ...p,
    tasks: delivered.get(p.id) ?? [],
    goals: [...(related.get(p.id) ?? [])].map(id => changes.get(id)!),
  }));
}

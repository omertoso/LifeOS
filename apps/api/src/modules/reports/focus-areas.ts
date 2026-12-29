import type { Prisma } from "@prisma/client";
import { areaState } from "../notes/metadata";

export async function focusAreas(db: Prisma.TransactionClient, sessions: Map<number, number>) {
  const candidates = await db.note.findMany({
    where: { tags: { contains: "领域" }, reportKey: null },
    select: { id: true, title: true, tags: true },
  });
  const areas = new Map(candidates.filter((n) => areaState(n.tags)).map((n) => [n.id, n.title]));
  const ids = [...sessions.keys(), ...areas.keys()];
  const edges = await db.entityLink.findMany({
    where: {
      OR: [
        { sourceType: "note", sourceId: { in: ids } },
        { targetType: "note", targetId: { in: ids } },
      ],
    },
    select: { sourceType: true, sourceId: true, targetType: true, targetId: true },
  });
  const membership = new Map<number, Set<number>>(),
    projects = new Map<number, Set<number>>(),
    via = new Map<number, Set<number>>();
  function add(map: Map<number, Set<number>>, id: number, value: number) {
    const values = map.get(id) ?? new Set<number>();
    values.add(value);
    map.set(id, values);
  }
  function connect(note: number, type: string, id: number) {
    if (type === "project") {
      if (areas.has(note)) add(projects, id, note);
      if (sessions.has(note)) add(via, note, id);
    }
    if (type === "note" && sessions.has(note) && areas.has(id)) add(membership, note, id);
  }
  for (const e of edges) {
    if (e.sourceType === "note") connect(e.sourceId, e.targetType, e.targetId);
    if (e.targetType === "note") connect(e.targetId, e.sourceType, e.sourceId);
  }
  const assignments = new Map<number, number>();
  for (const id of sessions.keys()) {
    for (const p of via.get(id) ?? []) for (const area of projects.get(p) ?? []) add(membership, id, area);
    const matched = [...(membership.get(id) ?? [])];
    const key = matched.length > 1 ? -1 : (matched[0] ?? 0);
    assignments.set(id, key);
  }
  return { assignments, areas };
}

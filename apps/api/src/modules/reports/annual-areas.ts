import type { Prisma } from "@prisma/client";
import { localDay, isRealDay } from "@lifeos/shared";
import { areaState, focusHeader, parseWeek, weekPrefix } from "../notes/metadata";
import { focusAreas } from "./focus-areas";

type Focus = { id: number; seconds: number };
type Week = {
  day: string;
  note: number | null;
  ideal: number | null;
  floor: number | null;
  complete: boolean;
  changedLater: boolean;
  focus: Focus[];
};
function monday(date: Date) {
  const d = new Date(date);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return localDay(d);
}
export async function annualAreas(tx: Prisma.TransactionClient, year: string) {
  const now = new Date(),
    current = monday(now);
  const links = await tx.entityLink.findMany({
    where: { sourceType: "note", targetType: "note", relation: { startsWith: weekPrefix + year + "-" } },
    select: { sourceId: true, targetId: true, relation: true },
    orderBy: { id: "desc" },
  });
  const latest = new Map<string, (typeof links)[number]>();
  for (const link of links) {
    const day = link.relation.slice(weekPrefix.length);
    const key = link.sourceId + "/" + day;
    if (!latest.has(key) && isRealDay(day) && day <= current && new Date(day + "T00:00:00").getDay() === 1)
      latest.set(key, link);
  }
  const plans = latest.size
    ? await tx.note.findMany({
        where: { id: { in: [...latest.values()].map((l) => l.targetId) } },
        select: { id: true, body: true, updatedAt: true },
      })
    : [];
  const byId = new Map(plans.map((n) => [n.id, n]));
  const headers = await tx.$queryRaw<
    { id: number; tags: string; header: string }[]
  >`SELECT id,tags,substr(body,1,128) AS header FROM "Note" WHERE reportKey IS NULL AND tags LIKE '%专注记录%' AND body LIKE '开始时间 %'`;
  const sessions = new Map<number, number>(),
    days = new Map<number, string>();
  for (const h of headers) {
    if (areaState(h.tags) || !h.tags.split(/[,，]/).some((t) => t.trim() === "专注记录")) continue;
    const parsed = focusHeader(h.header);
    if (!parsed) continue;
    const start = new Date(parsed.started);
    const day = monday(start);
    if (start > now || !day.startsWith(year + "-")) continue;
    sessions.set(h.id, parsed.seconds);
    days.set(h.id, day);
  }
  const { areas, assignments } = await focusAreas(tx, sessions);
  const groups = new Map<number, Map<string, Week>>();
  function week(id: number, day: string) {
    const dates = groups.get(id) ?? new Map<string, Week>();
    const row: Week = dates.get(day) ?? {
      day,
      note: null,
      ideal: null,
      floor: null,
      complete: day < current,
      changedLater: false,
      focus: [],
    };
    dates.set(day, row);
    groups.set(id, dates);
    return row;
  }
  for (const link of latest.values()) {
    const row = week(link.sourceId, link.relation.slice(weekPrefix.length));
    const n = byId.get(link.targetId);
    const plan = n && parseWeek(n.body);
    row.note = link.targetId;
    row.changedLater = !!n && monday(n.updatedAt) > row.day;
    if (plan && !row.changedLater) {
      row.ideal = plan.ideal;
      row.floor = plan.protectedMinutes;
    }
  }
  let shared = 0,
    unassigned = 0;
  for (const [id, seconds] of sessions) {
    const area = assignments.get(id) ?? 0;
    if (area === -1) shared += seconds;
    else if (!area) unassigned += seconds;
    else week(area, days.get(id)!).focus.push({ id, seconds });
  }
  const rows = [...groups].map(([id, dates]) => ({
    id,
    title: areas.get(id) ?? "原领域",
    weeks: [...dates.values()].sort((a, b) => b.day.localeCompare(a.day)),
  }));
  return { shared, unassigned, rows: rows.sort((a, b) => a.id - b.id) };
}

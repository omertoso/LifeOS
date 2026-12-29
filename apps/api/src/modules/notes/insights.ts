import type { Prisma } from "@prisma/client";
import { localDay } from "@lifeos/shared";
import { areaState, focusHeader } from "./metadata";

export async function insights(tx: Prisma.TransactionClient) {
  const today = new Date();
  const start = new Date(today);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const monday = localDay(start);
  start.setDate(start.getDate() + 6);
  const sunday = localDay(start);
  const links = await tx.entityLink.findMany({
    where: {
      OR: [
        { relation: "related" },
        { relation: { startsWith: "outcome_" } },
        { relation: { startsWith: "learning_" } },
      ],
    },
    select: { sourceType: true, sourceId: true, targetType: true, targetId: true, relation: true },
  });
  const related = new Map<string, Set<number>>();
  function connect(type: string, id: number, to: string, target: number) {
    const key = type + ":" + id + ":" + to;
    if (!related.has(key)) related.set(key, new Set());
    related.get(key)!.add(target);
  }
  const ids = (type: string, id: number, to: string) => [...(related.get(type + ":" + id + ":" + to) ?? [])];
  const resolved = new Set<number>();
  const learningTasks = new Set<number>();
  const outcomes = new Map<number, { goal: number; kind: string }>();
  for (const link of links) {
    const { sourceType: a, sourceId: i, targetType: b, targetId: j, relation: r } = link;
    if (r === "related" || r === "learning_project") {
      connect(a, i, b, j);
      connect(b, j, a, i);
    }
    if (r === "outcome_resolves") resolved.add(j);
    if (a === "goal" && b === "note" && r.startsWith("outcome_") && r !== "outcome_plan")
      outcomes.set(j, { goal: i, kind: r.slice(8) });
    if (b === "task" && r.startsWith("learning_schedule/")) learningTasks.add(j);
  }
  const notes = await tx.note.findMany({
    where: {
      OR: [
        ...["专注记录", "生活领域", "工作台/", "能力方向"].map((tag) => ({ tags: { contains: tag } })),
        { id: { in: [...outcomes.keys()] } },
        { reportKey: { startsWith: "learning/" } },
      ],
    },
    select: { id: true, title: true, tags: true, body: true, createdAt: true, reportKey: true },
    orderBy: { id: "desc" },
  });
  const areas = notes
    .filter((n) => !n.reportKey && areaState(n.tags) === "active")
    .map((n) => ({
      id: n.id,
      title: n.title,
      projects: ids("note", n.id, "project"),
      goals: ids("note", n.id, "goal"),
    }));
  const sessions = notes.flatMap((n) => {
    if (!n.tags?.split(/[,，]/).some((tag) => tag.trim() === "专注记录")) return [];
    const header = focusHeader(n.body);
    if (!header) return [];
    const tasks = ids("note", n.id, "task");
    return [
      {
        id: n.id,
        day: localDay(new Date(header.started)),
        seconds: header.seconds,
        projects: ids("note", n.id, "project"),
        task: tasks[0] ?? null,
        learning: tasks.some((id) => learningTasks.has(id)),
      },
    ];
  });
  const events = notes.flatMap((n) => {
    const proof = outcomes.get(n.id);
    const tag = n.tags
      ?.split(/[,，]/)
      .map((t) => t.trim())
      .find((t) => t.startsWith("工作台/"));
    const question = n.reportKey?.startsWith("learning/");
    if (!tag && !proof && !question) return [];
    return [
      {
        id: n.id,
        day: localDay(n.createdAt),
        title: n.title,
        kind: proof?.kind ?? (question ? "question" : tag!.slice(4)),
        goal: proof?.goal,
        projects: ids("note", n.id, "project"),
        resolved: resolved.has(n.id),
        body: tag ? n.body : n.body.slice(0, 240),
        tags: tag ? n.tags : null,
      },
    ];
  });
  const tasks = await tx.task.findMany({
    where: {
      subTasks: { none: {} },
      OR: [
        { dueDay: { gte: monday, lte: sunday } },
        { doneAt: null },
      ],
    },
    select: {
      id: true,
      title: true,
      projectId: true,
      dueDay: true,
      priority:true,
      stage:true,
      startMinute: true,
      endMinute: true,
      doneAt: true,
      _count: { select: { incoming: { where: { before: { doneAt: null } } } } },
    },
    orderBy: { dueDay: "asc" },
  });
  const sleep = await tx.healthLog.findMany({
    where: { sleepMinutes: { not: null } },
    select: { day: true, sleepMinutes: true },
  });
  return {
    monday,
    sunday,
    today: localDay(today),
    sessions,
    events,
    areas,
    sleep,
    tasks: tasks.filter(t=>t._count.incoming || (t.dueDay && t.dueDay>=monday && t.dueDay<=sunday)).map(({_count,...t})=>({...t,blocked:_count.incoming>0})),
    actions: tasks.filter(t=>!t.doneAt).map(({ _count, ...task }) => ({ ...task, blocked: _count.incoming > 0 })),
  };
}

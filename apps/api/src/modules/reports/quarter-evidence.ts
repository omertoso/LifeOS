import type { Prisma } from "@prisma/client";
import { ConflictException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { z } from "zod";
import { focusHeader, areaState } from "../notes/metadata";

const hash = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
type Tx = Prisma.TransactionClient;

// Read only values that were actually recorded by each cutoff. Current targets, units
// and completion flags are editable and are not historical measurements.
export async function quarterEvidence(
  db: Tx,
  start: Date,
  end: Date,
  sessions = new Map<number, number>(),
  validFocus = new Set<number>(),
  goalId?: number,
) {
  const cutoff = new Date(Math.min(end.getTime(), Date.now()));
  if (cutoff < start) return [];
  const measure = { id: true, createdAt: true, valueAfter: true, source: true } as const;
  const period = start.getFullYear() + "-Q" + (Math.floor(start.getMonth() / 3) + 1);
  const [goals, prior, links, reflections] = await Promise.all([
    db.goal.findMany({
      where: { id: goalId, createdAt: { lte: cutoff } },
      select: {
        id: true,
        title: true,
        createdAt: true,
        progressHistory: {
          where: { createdAt: { lte: cutoff } },
          select: measure,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 1,
        },
      },
      orderBy: { id: "desc" },
    }),
    db.goalProgress.findMany({
      where: { goalId, createdAt: { lt: start } },
      select: { goalId: true, ...measure },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      distinct: ["goalId"],
    }),
    db.entityLink.findMany({
      where: {
        sourceId: goalId,
        sourceType: "goal",
        targetType: "note",
        relation: {
          in: [
            "outcome_plan",
            "outcome_confirm",
            "outcome_work",
            "outcome_feedback",
            "outcome_obstacle",
            "outcome_resolution",
          ],
        },
        OR: goalId
          ? undefined
          : [
              { relation: "outcome_plan", createdAt: { lte: cutoff } },
              { createdAt: { gte: start, lte: cutoff } },
              { targetId: { in: [...sessions.keys()] } },
            ],
      },
      select: { sourceId: true, targetId: true, relation: true, createdAt:true },
      orderBy: { id: "desc" },
    }),
    db.note.findMany({
      where: { reportKey: { startsWith: "quarter-review/" + period + "/" + (goalId ? goalId + "/" : "") } },
      select: { id: true, createdAt: true, reportKey: true, title: true },
      orderBy: { id: "desc" },
    }),
  ]);
  const reviews = new Map<number, { id: number; createdAt: Date; title: string }[]>();
  for (const { reportKey, ...r } of reflections) {
    const key = Number(reportKey!.split("/")[2]);
    const list = reviews.get(key) ?? [];
    list.push(r);
    reviews.set(key, list);
  }
  const notes = links.length
    ? await db.note.findMany({
        where: { id: { in: links.map((e) => e.targetId) } },
        select: { id: true, createdAt: true, updatedAt: true, body: !!goalId, tags: !!goalId },
      })
    : [];
  if (goalId)
    for (const n of notes) {
      if (areaState(n.tags) || !n.tags?.split(/[,，]/).some((t) => t.trim() === "专注记录")) continue;
      const session = focusHeader(n.body.slice(0, 128));
      if (!session) continue;
      validFocus.add(n.id);
      const at = new Date(session.started);
      if (at >= start && at <= cutoff) sessions.set(n.id, session.seconds);
    }
  const byId = new Map(notes.map((n) => [n.id, n]));
  const opening = new Map(prior.map((p) => [p.goalId, p]));
  type Proof = { id: number; kind: string; seconds: number | null };
  const groups = new Map<number, Map<number, Proof>>();
  for (const edge of links) {
    const n = byId.get(edge.targetId);
    if (!n || (goalId && edge.relation === "outcome_plan" && n.createdAt > cutoff)) continue;
    const seconds = sessions.get(n.id) ?? null;
    const plan = edge.relation === "outcome_plan";
    if(seconds===null && (edge.createdAt>cutoff||(!plan&&edge.createdAt<start)))continue;
    if (!plan && seconds === null && (n.createdAt < start || n.createdAt > cutoff || validFocus.has(n.id)))
      continue;
    const group = groups.get(edge.sourceId) ?? new Map<number, Proof>();
    group.set(n.id, { id: n.id, kind: edge.relation.slice(8), seconds });
    groups.set(edge.sourceId, group);
  }
  return goals.map((g) => {
    const records = [...(groups.get(g.id)?.values() ?? [])];
    const last = g.progressHistory[0] ?? null;
    const changed =
      g.createdAt >= start || !!(last && last.createdAt >= start) || records.some((n) => n.kind !== "plan");
    const history = reviews.get(g.id) ?? [];
    const row = {
      id: g.id,
      title: g.title,
      created: g.createdAt >= start,
      changed: changed || history.length > 0,
      opening: opening.get(g.id) ?? null,
      last,
      records,
      history,
    };
    return { ...row, version: hash([period, row, records.map((r) => byId.get(r.id)?.updatedAt)]) };
  });
}

export const reflectionInput = z
  .object({
    period: z.string().regex(/^\d{4}-Q[1-4]$/),
    goal: z.number().int().positive(),
    version: z.string().length(64),
    choice: z.enum(["延续", "调整", "主动停止", "暂不决定"]),
    insight: z.string().trim().min(1).max(1000),
    cost: z.string().trim().max(500),
    reason: z.string().trim().max(500),
  })
  .refine((v) => v.choice !== "主动停止" || !!v.reason, "请写下主动停止的理由");

export async function reflectQuarter(tx: Tx, input: z.infer<typeof reflectionInput>, start: Date, end: Date) {
  const reportKey = ["quarter-review", input.period, input.goal, hash(input)].join("/");
  const prior = await tx.note.findUnique({ where: { reportKey }, select: { id: true } });
  if (prior) return prior;
  const [r] = await quarterEvidence(tx, start, end, undefined, undefined, input.goal);
  if (!r || r.version !== input.version) throw new ConflictException("季度证据或判断已变化，请重新核对");
  const point = (v: {id:number; valueAfter:number;createdAt:Date}|null) =>
    v ? v.valueAfter + " · 流水 #" + v.id + " · " + v.createdAt.toISOString() : "未记录";
  const focus = r.records.filter((n) => n.seconds !== null);
  const labels: Record<string, string> = {
    plan: "原始标准",
    confirm: "达成确认",
    work: "作品",
    feedback: "反馈",
    obstacle: "卡点",
    resolution: "解决办法",
  };
  const body = [
    input.period + " · KR #" + r.id + " · " + r.title,
    "我的决定 · " + input.choice,
    "值得保留的探索\n" + input.insight,
    input.cost && "实际代价\n" + input.cost,
    input.reason && "判断依据\n" + input.reason,
    "记录时的季度证据",
    "季初前 · " + (r.created ? "本季新建" : point(r.opening)),
    "截至本季 · " + point(r.last),
    "直接关联专注 · " + (focus.length ? focus.reduce((sum, n) => sum + (n.seconds ?? 0), 0) + " 秒" : "未记录"),
    r.records.map((n) => labels[n.kind] + " #" + n.id).join("、"),
  ]
    .filter(Boolean)
    .join("\n\n");
  const note = await tx.note.create({
    data: {
      reportKey,
      title: (input.period + " · " + input.choice + " · " + r.title).slice(0, 180),
      tags: "季度判断",
      body,
      inbox: false,
    },
    select: { id: true },
  });
  await tx.entityLink.createMany({
    data: [
      { sourceType: "goal", sourceId: r.id, targetType: "note", targetId: note.id, relation: "quarter_review" },
      ...r.records.map((n) => ({
        sourceType: "note",
        sourceId: note.id,
        targetType: "note",
        targetId: n.id,
        relation: "quarter_basis",
      })),
    ],
  });
  return note;
}

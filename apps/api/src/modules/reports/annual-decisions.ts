import type { Prisma } from "@prisma/client";
import { localDay } from "@lifeos/shared";

const labels = {
  "week-decision": "项目取舍",
  commitment: "季度承诺",
  "quarter-review": "季度判断",
  trial: "改进试验",
  "trial-result": "验证结论",
  confirm: "达成确认",
  work: "作品",
};
type Kind = keyof typeof labels;
type Item = { id: number; title: string; createdAt: Date; reportKey: string | null };
function describe(n: Item, periods: Map<number, string>, works: Set<number>) {
  const [kind, first, second] = n.reportKey?.split("/") ?? [];
  switch (kind) {
    case "week-decision":
      return { kind, period: first ? first + " 起的一周" : null };
    case "commitment":
    case "quarter-review":
      return { kind, period: first ?? null };
    case "trial":
      return { kind, period: second ?? null };
    case "trial-result":
      return { kind, period: periods.get(Number(first)) ?? null };
    default:
      return { kind: works.has(n.id) ? "work" as const : "confirm" as const, period: null };
  }
}

export async function annualDecisions(tx: Prisma.TransactionClient, year: string) {
  const createdAt = {
    gte: new Date(year + "-01-01T00:00:00"),
    lt: new Date(String(Number(year) + 1) + "-01-01T00:00:00"),
  };
  const select = { id: true, title: true, createdAt: true, reportKey: true } as const;
  const evidence = await tx.entityLink.findMany({
    where: { sourceType: "goal", targetType: "note", relation: { in: ["outcome_confirm", "outcome_work"] }, createdAt },
    select: { targetId: true, relation: true },
  });
  const works = new Set(evidence.filter(e => e.relation === "outcome_work").map(e => e.targetId));
  // Include decisions recorded this year and later additions to this year's periods.
  const rows = await tx.note.findMany({
    where: {
      OR: [
        {
          createdAt,
          OR: ["week-decision/", "commitment/", "quarter-review/", "trial/", "trial-result/"].map(
            (startsWith) => ({ reportKey: { startsWith } }),
          ),
        },
        { createdAt, id: { in: evidence.map((e) => e.targetId) } },
        { reportKey: { startsWith: "week-decision/" + year + "-" } },
        { reportKey: { startsWith: "commitment/" + year + "-Q" } },
        { reportKey: { startsWith: "quarter-review/" + year + "-Q" } },
        { reportKey: { startsWith: "trial/", contains: "/" + year + "-W" } },
      ],
    },
    select,
  });
  const trials = new Map(
    rows.filter((r) => r.reportKey?.startsWith("trial/")).map((r) => [r.id, r.reportKey!.split("/")[2]!]),
  );
  const missing = rows
    .filter((r) => r.reportKey?.startsWith("trial-result/"))
    .map((r) => Number(r.reportKey!.split("/")[1]))
    .filter((id) => Number.isSafeInteger(id) && !trials.has(id));
  if (missing.length) {
    const parents = await tx.note.findMany({
      where: { id: { in: missing }, reportKey: { startsWith: "trial/" } },
      select: { id: true, reportKey: true },
    });
    for (const p of parents) trials.set(p.id, p.reportKey!.split("/")[2]!);
  }
  const linked = [...trials].filter(([, week]) => week?.startsWith(year + "-W")).map(([id]) => id);
  if (linked.length) {
    const links = await tx.entityLink.findMany({
      where: {sourceType:"note",targetType:"note",relation:"trial_verdict",targetId:{in:linked}},
      select: {sourceId:true}
    });
    const outside = await tx.note.findMany({
      where: { id:{in:links.map(l=>l.sourceId)}, NOT: { createdAt }, reportKey: { startsWith: "trial-result/" } },
      select,
    });
    const ids = new Set(linked);
    rows.push(...outside.filter((n) => ids.has(Number(n.reportKey!.split("/")[1]))));
  }
  return rows
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id)
    .map((n) => {
      const { kind, period } = describe(n, trials, works);
      return { id: n.id, title: n.title, day: localDay(n.createdAt), category: labels[kind as Kind], period };
    });
}

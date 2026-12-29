export const watchDefaults = {
  days: 7,
  trials: false,
  practice: false,
  stalled: false,
  blocked: false,
  decisions: false,
  deadlines: false,
};
export type WatchSettings = typeof watchDefaults;
type Source = {
  today: string;
  projects: { status: string; attention?: { idleDays: number; nextMilestone: string | null } }[];
  tasks: { blocked: boolean; doneAt: string | null }[];
  events: { id: number; kind: string; tags: string | null }[];
};
type Rule = {
  id: Exclude<keyof WatchSettings, "days">;
  name: string;
  to: string;
  count: (d: Source, s: WatchSettings) => number;
};
export const watchRules: Rule[] = [
  ...(["trials", "practice"] as const).map((id) => ({
    id,
    name: id === "practice" ? "练习需要复测" : "试验需要评估",
    to: id === "practice" ? "/practice" : "/lab",
    count: (d: Source) => {
      const follow = id === "practice" ? "复测" : "评估";
      const latest = new Map<number, Source["events"][number]>();
      for (const event of d.events) {
        if (event.kind !== follow) continue;
        const parent = Number(event.tags?.match(/来源=(\d+)/)?.[1]);
        if (!latest.has(parent)) latest.set(parent, event);
      }
      return d.events.filter((n) => {
        if (n.kind !== (id === "practice" ? "练习" : "试验")) return false;
        const next = latest.get(n.id);
        if (next && id === "trials") return false;
        return ((next ?? n).tags?.match(/(?:复测日|验证日)=([\d-]+)/)?.[1] ?? "9999") <= d.today;
      }).length;
    },
  })),
  {
    id: "stalled",
    name: "项目长期未推进",
    to: "/portfolio",
    count: (d, s) =>
      d.projects.filter((p) => p.status === "active" && (p.attention?.idleDays ?? 0) >= s.days).length,
  },
  {
    id: "blocked",
    name: "任务等待前置",
    to: "/bottlenecks",
    count: (d) => d.tasks.filter((t) => t.blocked && !t.doneAt).length,
  },
  {
    id: "deadlines",
    name: "里程碑已到期",
    to: "/milestones",
    count: (d) =>
      d.projects.filter(
        (p) => p.status === "active" && p.attention?.nextMilestone && p.attention.nextMilestone <= d.today,
      ).length,
  },
  {
    id: "decisions",
    name: "决策需要验证",
    to: "/decisions",
    count: (d) => {
      const reviewed = new Set(
        d.events.filter((n) => n.kind === "验证").map((n) => n.tags?.match(/来源=(\d+)/)?.[1]),
      );
      return d.events.filter(
        (n) =>
          n.kind === "决策" &&
          (n.tags?.match(/验证日=([\d-]+)/)?.[1] ?? "9999") <= d.today &&
          !reviewed.has(String(n.id)),
      ).length;
    },
  },
];
export function watchMatches(d: Source, s: WatchSettings) {
  return watchRules.filter((r) => s[r.id] && r.count(d, s) > 0);
}

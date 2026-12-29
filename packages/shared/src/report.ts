export const reportSections = ["tasks", "habits", "notes", "focus", "areas", "ledger", "health"] as const;
export type ReportSection = (typeof reportSections)[number];
export const growthSections: ReportSection[] = ["tasks", "habits", "notes", "focus", "areas"];
export const workSections: ReportSection[] = ["tasks", "focus"];

interface Summary {
  bounds: { start: string; end: string };
  tasks: {
    done: number;
    created: number;
    overdue: number;
    backlog?: { opening: number; added: number; closing: number };
  };
  habits: { checkCount: number };
  notes: { created: number };
  ledger: { incomeYuan: number; expenseYuan: number; balanceYuan: number };
  health: { exerciseMinutes: number; loggedDays: number };
  activity: { seconds: number; areas: { title: string; seconds: number }[] };
}

export function reportBody(report: Summary, content = "", sections = growthSections) {
  const show = (section: ReportSection) => sections.includes(section);
  const lines = [report.bounds.start + " 至 " + report.bounds.end];
  if (show("tasks")) lines.push(`任务完成 ${report.tasks.done} 项，新增 ${report.tasks.created} 项`);
  if (show("tasks") && report.tasks.backlog) {
    const { opening, added, closing } = report.tasks.backlog;
    lines.push(`逾期 · 期初积压 ${opening} 项，期内新增 ${added} 项，未清 ${closing} 项`);
  }
  if (show("habits")) lines.push(`习惯打卡 ${report.habits.checkCount} 次`);
  if (show("notes")) lines.push(`新增笔记 ${report.notes.created} 篇`);
  if (show("focus")) lines.push("专注合计 " + report.activity.seconds + " 秒");
  if (show("areas")) lines.push(...report.activity.areas.map((a) => a.title + " · " + a.seconds + " 秒"));
  if (show("ledger"))
    lines.push(
      `收入 ¥${report.ledger.incomeYuan}，支出 ¥${report.ledger.expenseYuan}，结余 ¥${report.ledger.balanceYuan}`,
    );
  if (show("health"))
    lines.push(`运动 ${report.health.exerciseMinutes} 分钟，记录健康 ${report.health.loggedDays} 天`);
  if (content.trim()) lines.push("", "我的复盘", content.trim());
  return lines.join("\n");
}

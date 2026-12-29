import {createElement} from "react"
import type { ComponentType } from "react";

/**
 * 页面代码的统一入口：路由懒加载、悬停预取都用这一份 loader。
 *
 * 每个页面是独立 chunk。首屏只下载「今日」，其余页面在鼠标悬停导航时
 * 提前拉取，点进去时无需现下载。
 *
 * queryKey 预取见 SideNav 的 PREFETCH_ROUTES，键必须覆盖这里的全部路径。
 */
export const PAGE_LOADERS: Record<string, () => Promise<{ default: ComponentType }>> = {
  "/learning": () => import("./Life").then(m => ({ default: m.LearningPlan })),
  "/actions": () => import("./Direction").then(m=>({default:m.Actions})),
  "/strategy": () => import("./Direction").then(m=>({default:m.Strategy})),
  "/opportunities": () => import("./Studio").then(m=>({default:()=>createElement(m.Studio,{kind:"机会"})})),
  "/project-health": () => import("./Direction").then(m=>({default:m.Health})),
  "/sop": () => import("./Studio").then(m=>({default:()=>createElement(m.Studio,{kind:"流程"})})),
  "/practice": () => import("./Studio").then(m=>({default:()=>createElement(m.Studio,{kind:"练习"})})),
  "/lab": () => import("./Studio").then(m=>({default:()=>createElement(m.Studio,{kind:"试验"})})),
  "/showcase": () => import("./Studio").then(m=>({default:()=>createElement(m.Studio,{kind:"作品"})})),
  "/turns": () => import("./Studio").then(m=>({default:()=>createElement(m.Studio,{kind:"转折"})})),
  "/limits": () => import("./Studio").then(m=>({default:()=>createElement(m.Studio,{kind:"底线"})})),
  "/settings-history": () => import("./PreferencesBackup"),
  "/week": () => import("./Work").then(m=>({default:m.Week})),
  "/portfolio": () => import("./Work").then(m=>({default:m.Portfolio})),
  "/investment": () => import("./Work").then(m=>({default:m.Investment})),
  "/balance": () => import("./Work").then(m=>({default:m.Balance})),
  "/skills": () => import("./Growth").then(m=>({default:m.Skills})),
  "/bottlenecks": () => import("./Growth").then(m=>({default:m.Bottlenecks})),
  "/timeline": () => import("./Growth").then(m=>({default:m.Timeline})),
  "/decisions": () => import("./Growth").then(m=>({default:m.Decisions})),
  "/principles": () => import("./Growth").then(m=>({default:m.Principles})),
  "/calibration": () => import("./Growth").then(m=>({default:m.Calibration})),
  "/resources": () => import("./Growth").then(m=>({default:m.Resources})),
  "/energy": () => import("./Growth").then(m=>({default:m.Energy})),
  "/templates": () => import("./Tools").then(m=>({default:m.Templates})),
  "/automation": () => import("./Tools").then(m=>({default:m.Automation})),
  "/coach": () => import("./Tools").then(m=>({default:m.Coach})),
  "/vision": () => import("./Life").then(m => ({ default: m.Vision })),
  "/annual": () => import("./Life").then(m => ({ default: m.Annual })),
  "/results": () => import("./Life").then(m => ({ default: m.Results })),
  "/milestones": () => import("./Life").then(m => ({ default: m.Milestones })),
  "/experiments": () => import("./Life").then(m => ({ default: m.Experiments })),
  "/integrations": () => import("./Life").then(m => ({ default: m.Integrations })),
  "/preferences": () => import("./Life").then(m => ({ default: m.Preferences })),
  "/inbox": () => import("./Inbox").then(m=>({default:m.InboxPage})),
  "/tasks": () => import("./Tasks").then((m) => ({ default: m.TasksPage })),
  "/calendar": () => import("./Calendar").then((m) => ({ default: m.CalendarPage })),
  "/habits": () => import("./Habits").then((m) => ({ default: m.HabitsPage })),
  "/ledger": () => import("./Ledger").then((m) => ({ default: m.LedgerPage })),
  "/diary": () => import("./Diary").then((m) => ({ default: m.DiaryPage })),
  "/health": () => import("./Health").then((m) => ({ default: m.HealthPage })),
  "/monitors": () => import("./Monitors").then((m) => ({ default: m.MonitorsPage })),
  "/reading": () => import("./Reading").then((m) => ({ default: m.ReadingPage })),
  "/areas": () => import("./Areas").then((m) => ({ default: m.AreasPage })),
  "/goals": () => import("./Goals").then((m) => ({ default: m.GoalsPage })),
  "/projects": () => import("./Projects").then((m) => ({ default: m.ProjectsPage })),
  "/projects/:id/wiki": () => import("./ProjectWiki").then(m=>({default:m.ProjectWikiPage})),
  "/projects/:id": () => import("./ProjectDetail").then((m) => ({ default: m.ProjectDetailPage })),
  "/notes": () => import("./Notes").then((m) => ({ default: m.NotesPage })),
  "/renewals": () => import("./Renewals").then((m) => ({ default: m.RenewalsPage })),
  "/reports": () => import("./Reports").then((m) => ({ default: m.ReportsPage })),
  "/backup": () => import("./Backup").then((m) => ({ default: m.BackupPage })),
};

/** 预取某页的代码（不渲染）。重复调用无副作用：ES 模块只加载一次。 */
export function prefetchPageCode(path: string): void {
  const loader = PAGE_LOADERS[path];
  if (loader) void loader().catch(() => undefined);
}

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
  "/tasks": () => import("./Tasks").then((m) => ({ default: m.TasksPage })),
  "/calendar": () => import("./Calendar").then((m) => ({ default: m.CalendarPage })),
  "/habits": () => import("./Habits").then((m) => ({ default: m.HabitsPage })),
  "/ledger": () => import("./Ledger").then((m) => ({ default: m.LedgerPage })),
  "/diary": () => import("./Diary").then((m) => ({ default: m.DiaryPage })),
  "/contacts": () => import("./Contacts").then((m) => ({ default: m.ContactsPage })),
  "/health": () => import("./Health").then((m) => ({ default: m.HealthPage })),
  "/monitors": () => import("./Monitors").then((m) => ({ default: m.MonitorsPage })),
  "/reading": () => import("./Reading").then((m) => ({ default: m.ReadingPage })),
  "/goals": () => import("./Goals").then((m) => ({ default: m.GoalsPage })),
  "/projects": () => import("./Projects").then((m) => ({ default: m.ProjectsPage })),
  "/projects/:id": () => import("./ProjectDetail").then((m) => ({ default: m.ProjectDetailPage })),
  "/notes": () => import("./Notes").then((m) => ({ default: m.NotesPage })),
  "/renewals": () => import("./Renewals").then((m) => ({ default: m.RenewalsPage })),
  "/leads": () => import("./Leads").then((m) => ({ default: m.LeadsPage })),
  "/reports": () => import("./Reports").then((m) => ({ default: m.ReportsPage })),
  "/backup": () => import("./Backup").then((m) => ({ default: m.BackupPage })),
};

/** 预取某页的代码（不渲染）。重复调用无副作用：ES 模块只加载一次。 */
export function prefetchPageCode(path: string): void {
  const loader = PAGE_LOADERS[path];
  if (loader) void loader().catch(() => undefined);
}

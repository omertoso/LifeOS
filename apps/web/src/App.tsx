import { lazy, type ComponentType } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { App as AntdApp, ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";
import { getAntdTheme } from "./theme/antd";
import { useTheme } from "./hooks/useTheme";
import { AppShell } from "./components/layout/AppShell";
import { TodayPage } from "./pages/Today";
import { PAGE_LOADERS } from "./pages/routes";

/**
 * 路由懒加载：首屏只下载「今日」页，其余页面按需加载。
 *
 * 每个页面是独立 chunk（见 pages/routes.ts）。首屏入口只保留
 * ConfigProvider / App 这类全局必需的 antd 组件；检索面板、窄屏抽屉等
 * 带大量 antd 依赖的部分改为按需加载，不再跟着首屏下载。
 *
 * 骨架屏：lazy 组件加载期间 Suspense 回退到与页面同构的骨架，
 * 避免页面空白。
 */
const page = (path: string) => lazy(PAGE_LOADERS[path] as () => Promise<{ default: ComponentType }>);

const TasksPage = page("/tasks");
const CalendarPage = page("/calendar");
const HabitsPage = page("/habits");
const LedgerPage = page("/ledger");
const DiaryPage = page("/diary");
const ContactsPage = page("/contacts");
const HealthPage = page("/health");
const MonitorsPage = page("/monitors");
const ReadingPage = page("/reading");
const GoalsPage = page("/goals");
const ProjectsPage = page("/projects");
const ProjectDetailPage = page("/projects/:id");
const NotesPage = page("/notes");
const RenewalsPage = page("/renewals");
const LeadsPage = page("/leads");
const ReportsPage = page("/reports");
const BackupPage = page("/backup");

export function App() {
  const { mode } = useTheme();
  return (
    <ConfigProvider locale={zhCN} theme={getAntdTheme(mode)}>
      {/* AntdApp 必须在 ConfigProvider 内部，否则 .ant-app 会注入默认浅色黑字 rgba(0,0,0,0.88) */}
      <AntdApp>
        <BrowserRouter>
          <Routes>
            <Route element={<AppShell />}>
              {/* 今日页不懒加载：首屏直接渲染，避免额外往返 */}
              <Route path="/" element={<TodayPage />} />
              <Route path="/tasks" element={<TasksPage />} />
              <Route path="/calendar" element={<CalendarPage />} />
              <Route path="/habits" element={<HabitsPage />} />
              <Route path="/ledger" element={<LedgerPage />} />
              <Route path="/diary" element={<DiaryPage />} />
              <Route path="/contacts" element={<ContactsPage />} />
              <Route path="/health" element={<HealthPage />} />
              <Route path="/monitors" element={<MonitorsPage />} />
              <Route path="/reading" element={<ReadingPage />} />
              <Route path="/goals" element={<GoalsPage />} />
              <Route path="/projects" element={<ProjectsPage />} />
              <Route path="/projects/:id" element={<ProjectDetailPage />} />
              <Route path="/notes" element={<NotesPage />} />
              <Route path="/renewals" element={<RenewalsPage />} />
              <Route path="/leads" element={<LeadsPage />} />
              <Route path="/reports" element={<ReportsPage />} />
              <Route path="/backup" element={<BackupPage />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </AntdApp>
    </ConfigProvider>
  );
}

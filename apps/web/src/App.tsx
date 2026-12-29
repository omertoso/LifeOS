import { Desk } from "./components/workbench/context";
import { lazy, type ComponentType } from "react";
import { BrowserRouter, Navigate, Route, Routes, useParams } from "react-router-dom";
import { WorkbenchProvider } from "./components/ui/overlays";
import { AppShell } from "./components/layout/AppShell";
import { TodayPage } from "./pages/Today";
import { PAGE_LOADERS } from "./pages/routes";

const page = (path: string) => lazy(PAGE_LOADERS[path] as () => Promise<{ default: ComponentType }>);

const LearningPage = page("/learning");
const ActionsRoute = page("/actions");
const StrategyRoute = page("/strategy");
const OpportunitiesRoute = page("/opportunities");
const ProjectHealthRoute = page("/project-health");
const SopRoute = page("/sop");
const PracticeRoute = page("/practice");
const LabRoute = page("/lab");
const ShowcaseRoute = page("/showcase");
const TurnsRoute = page("/turns");
const LimitsRoute = page("/limits");
const SettingsHistoryRoute = page("/settings-history");
const WeekPage = page("/week");
const PortfolioPage = page("/portfolio");
const InvestmentPage = page("/investment");
const BalancePage = page("/balance");
const SkillsPage = page("/skills");
const BottlenecksPage = page("/bottlenecks");
const TimelinePage = page("/timeline");
const DecisionsPage = page("/decisions");
const PrinciplesPage = page("/principles");
const CalibrationPage = page("/calibration");
const ResourcesPage = page("/resources");
const EnergyPage = page("/energy");
const TemplatesPage = page("/templates");
const AutomationPage = page("/automation");
const CoachPage = page("/coach");
const VisionPage = page("/vision");
const AnnualPage = page("/annual");
const ResultsPage = page("/results");
const MilestonesPage = page("/milestones");
const ExperimentsPage = page("/experiments");
const IntegrationsPage = page("/integrations");
const PreferencesPage = page("/preferences");
const InboxPage = page("/inbox");
const TasksPage = page("/tasks");
const CalendarPage = page("/calendar");

const LedgerPage = page("/ledger");
const DiaryPage = page("/diary");
const HealthPage = page("/health");
const MonitorsPage = page("/monitors");
const ReadingPage = page("/reading");
const AreasPage = page("/areas");
const GoalsPage = page("/goals");
const ProjectsPage = page("/projects");
const ProjectWiki = page("/projects/:id/wiki");
const ProjectView = page("/projects/:id");
function ProjectDetailPage() {
  const { id } = useParams();
  return <ProjectView key={id} />;
}
const NotesPage = page("/notes");
const RenewalsPage = page("/renewals");
const ReportsPage = page("/reports");
const BackupPage = page("/backup");

export function App() {
  return (
    <WorkbenchProvider>
      <BrowserRouter>
        <Desk>
          <Routes>
            <Route element={<AppShell />}>
              {/* 今日页不懒加载：首屏直接渲染，避免额外往返 */}
              <Route path="/" element={<TodayPage />} />
              <Route path="/learning" element={<LearningPage />} />
              <Route path="/actions" element={<ActionsRoute />} />
              <Route path="/strategy" element={<StrategyRoute />} />
              <Route path="/opportunities" element={<OpportunitiesRoute />} />
              <Route path="/project-health" element={<ProjectHealthRoute />} />
              <Route path="/sop" element={<SopRoute />} />
              <Route path="/practice" element={<PracticeRoute />} />
              <Route path="/lab" element={<LabRoute />} />
              <Route path="/showcase" element={<ShowcaseRoute />} />
              <Route path="/turns" element={<TurnsRoute />} />
              <Route path="/limits" element={<LimitsRoute />} />
              <Route path="/settings-history" element={<SettingsHistoryRoute />} />
              <Route path="/week" element={<WeekPage />} />
              <Route path="/portfolio" element={<PortfolioPage />} />
              <Route path="/investment" element={<InvestmentPage />} />
              <Route path="/balance" element={<BalancePage />} />
              <Route path="/skills" element={<SkillsPage />} />
              <Route path="/bottlenecks" element={<BottlenecksPage />} />
              <Route path="/timeline" element={<TimelinePage />} />
              <Route path="/decisions" element={<DecisionsPage />} />
              <Route path="/principles" element={<PrinciplesPage />} />
              <Route path="/calibration" element={<CalibrationPage />} />
              <Route path="/resources" element={<ResourcesPage />} />
              <Route path="/energy" element={<EnergyPage />} />
              <Route path="/templates" element={<TemplatesPage />} />
              <Route path="/automation" element={<AutomationPage />} />
              <Route path="/coach" element={<CoachPage />} />
              <Route path="/vision" element={<VisionPage />} />
              <Route path="/annual" element={<AnnualPage />} />
              <Route path="/results" element={<ResultsPage />} />
              <Route path="/milestones" element={<MilestonesPage />} />
              <Route path="/experiments" element={<ExperimentsPage />} />
              <Route path="/integrations" element={<IntegrationsPage />} />
              <Route path="/preferences" element={<PreferencesPage />} />
              <Route path="/inbox" element={<InboxPage />} />
              <Route path="/tasks" element={<TasksPage />} />
              <Route path="/calendar" element={<CalendarPage />} />
              <Route path="/habits" element={<Navigate replace to="/?habits=1" />} />
              <Route path="/ledger" element={<LedgerPage />} />
              <Route path="/diary" element={<DiaryPage />} />
              <Route path="/contacts" element={<Navigate to="/" replace />} />
              <Route path="/health" element={<HealthPage />} />
              <Route path="/monitors" element={<MonitorsPage />} />
              <Route path="/reading" element={<ReadingPage />} />
              <Route path="/areas" element={<AreasPage />} />
              <Route path="/goals" element={<GoalsPage />} />
              <Route path="/projects" element={<ProjectsPage />} />
              <Route path="/projects/:id/wiki" element={<ProjectWiki />} />
              <Route path="/projects/:id" element={<ProjectDetailPage />} />
              <Route path="/notes" element={<NotesPage />} />
              <Route path="/renewals" element={<RenewalsPage />} />
              <Route path="/leads" element={<Navigate to="/" replace />} />
              <Route path="/reports" element={<ReportsPage />} />
              <Route path="/backup" element={<BackupPage />} />
            </Route>
          </Routes>
        </Desk>
      </BrowserRouter>
    </WorkbenchProvider>
  );
}

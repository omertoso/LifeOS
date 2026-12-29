import type { ReactNode } from "react";

import {
  CalendarClock as WeekIcon,
  Gauge,
  Timer,
  Network,
  ShieldAlert,
  Route,
  FileCheck,
  BookMarked as RuleIcon,
  Boxes,
  Zap,
  Sparkles,
  Battery,
  Waypoints,
  Compass,
  Map,
  CalendarRange,
  Flag,
  GraduationCap,
  BookMarked,
  FlaskConical,
  Trophy,
  Plug,
  Settings,
  CalendarClock,
} from "lucide-react";
import {
  Inbox,
  CalendarCheck,
  Layers,
  Notebook,
  TrendingUp,
  Archive,
  Settings2,
  ListChecks,
  CalendarDays,
  Repeat,
  Wallet,
  BookOpen,
  HeartPulse,
  Activity,
  Bell,
  Target,
  Rss,
  ChartColumn,
  FolderKanban,
  Library,
  DatabaseBackup,
  type LucideIcon,
} from "lucide-react";
const I = {
  today: CalendarCheck,
  action: Layers,
  record: Notebook,
  growth: TrendingUp,
  archive: Archive,
  system: Settings2,
  tasks: ListChecks,
  calendar: CalendarDays,
  habits: Repeat,
  ledger: Wallet,
  diary: BookOpen,
  health: HeartPulse,
  monitors: Activity,
  renewals: Bell,
  goals: Target,
  reading: Rss,
  reports: ChartColumn,
  projects: FolderKanban,
  notes: Library,
  backup: DatabaseBackup,
};
function icon(Icon: LucideIcon) {
  return <Icon aria-hidden="true" />;
}

export interface NavItem {
  key: string;
  label: string;
  icon: ReactNode;
  /** 右侧计数（真实数据，不为氛围造数） */
  count?: string;
}

export interface NavModule {
  /** 模块 id，用于持久化折叠状态 */
  id: string;
  /** 中文模块名 */
  label: string;
  /** 英文标签（大写窄体，作技术层） */
  en: string;
  icon: ReactNode;
  items: NavItem[];
}

/** 独立入口：最高频，不参与折叠 */
export const TODAY_ITEM: NavItem = { key: "/", label: "今日", icon: icon(I.today) };

function item(key: string, label: string, glyph: LucideIcon): NavItem {
  return { key, label, icon: icon(glyph) };
}

export const PINNED = [
  TODAY_ITEM,
  item("/week", "本周", WeekIcon),
  item("/inbox", "收集箱", Inbox),
  item("/calendar", "日历", I.calendar),
];
export const NAV_MODULES: NavModule[] = [
  {
    id: "growth",
    label: "人生规划",
    en: "DIRECTION",
    icon: icon(Compass),
    items: [
      item("/strategy", "战略地图", Network),
      item("/vision", "人生蓝图", Map),
      item("/opportunities", "机会池", Sparkles),
      item("/areas", "领域", Layers),
      item("/goals", "OKR", Target),
      item("/annual", "年度规划", CalendarRange),
    ],
  },
  {
    id: "action",
    label: "项目工作台",
    en: "ACTION",
    icon: icon(I.action),
    items: [
      item("/projects", "项目", I.projects),
      item("/actions", "行动驾驶舱", Gauge),
      item("/portfolio", "项目组合", Boxes),
      item("/project-health", "项目健康度", Activity),
      item("/sop", "个人 SOP", ListChecks),
      item("/templates", "项目模板", Library),
      item("/projects?schedule=all", "全局排期", CalendarClock),
      item("/milestones", "里程碑", Flag),
    ],
  },
  {
    id: "learn",
    label: "学习与突破",
    en: "LEARN",
    icon: icon(GraduationCap),
    items: [
      item("/learning", "学习计划", BookMarked),
      item("/skills", "能力地图", Network),
      item("/practice", "刻意练习", Repeat),
      item("/bottlenecks", "瓶颈中心", ShieldAlert),
      item("/resources", "资源库", BookMarked),
      item("/reading", "RSS 订阅", I.reading),
      item("/reading?words=1", "生词本", BookOpen),
      item("/lab", "成长实验室", FlaskConical),
      item("/experiments", "学习实验", FlaskConical),
    ],
  },
  {
    id: "archive",
    label: "成果与思考",
    en: "ARCHIVE",
    icon: icon(I.archive),
    items: [
      item("/showcase", "个人作品集", Trophy),
      item("/results", "成果库", Trophy),
      item("/turns", "人生里程碑", Flag),
      item("/timeline", "成长时间线", Route),
      item("/decisions", "决策日志", FileCheck),
      item("/principles", "个人原则", RuleIcon),
      item("/notes?view=project", "项目笔记", Library),
      item("/notes", "笔记", Notebook),
    ],
  },
  {
    id: "analysis",
    label: "复盘与分析",
    en: "REVIEW",
    icon: icon(ChartColumn),
    items: [
      item("/reports", "周期复盘", I.reports),
      item("/calibration", "长期回顾", Waypoints),
      item("/investment", "时间投入", Timer),
      item("/balance", "领域仪表盘", Gauge),
      item("/energy", "精力记录", Battery),
      item("/coach", "复盘助手", Sparkles),
    ],
  },
  {
    id: "record",
    label: "生活管理",
    en: "LIFE",
    icon: icon(HeartPulse),
    items: [
      item("/diary", "日记", I.diary),
      item("/limits", "生活底线", ShieldAlert),
      item("/health", "健康", I.health),
      item("/ledger", "财务概览", I.ledger),
      item("/renewals", "到期提醒", I.renewals),
    ],
  },
  {
    id: "system",
    label: "设置与集成",
    en: "SYSTEM",
    icon: icon(I.system),
    items: [
      item("/monitors", "服务监控", I.monitors),
      item("/settings-history", "配置与恢复", DatabaseBackup),
      item("/backup", "数据备份", I.backup),
      item("/integrations", "集成与同步", Plug),
      item("/automation", "自动化", Zap),
      item("/preferences", "偏好设置", Settings),
    ],
  },
];

/** 路由 → 页面标题 */
export const ROUTE_TITLES: Record<string, string> = {
  "/": "今日",
  "/week": "本周",
  "/tasks": "任务",
  "/inbox": "收集箱",
  "/calendar": "任务日历",
  "/habits": "习惯打卡",
  "/ledger": "记账",
  "/diary": "日记",
  "/health": "健康记录",
  "/monitors": "监控提醒",
  "/areas": "领域",
  "/goals": "OKR",
  "/reading": "RSS 订阅",
  "/reports": "周期复盘",
  "/backup": "数据备份",
  "/notes": "笔记",
  "/projects": "项目",
  "/renewals": "到期提醒",
};

/** 路由 → 所属模块 id（用于自动展开当前所在模块） */
export const ROUTE_MODULE: Record<string, string> = {};
for (const m of NAV_MODULES) {
  for (const it of m.items) {
    ROUTE_MODULE[it.key] = m.id;
    ROUTE_TITLES[it.key] ??= it.label;
  }
}

export const HABIT_ICON = icon(I.habits);
export const TASK_ICON = icon(I.tasks);
ROUTE_MODULE["/tasks"] = "action";

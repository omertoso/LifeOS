/** 与 API 响应一一对应的类型（单用户，无分页会话概念） */

/** 关联项目的精简信息（任务 / 账单列表内联用） */
export interface ProjectRef {
  id: number;
  name: string;
}

/** 任务阶段：doneAt 为空时才有意义（已完成的任务不看 stage） */
export type TaskStage = "todo" | "doing";

export interface TimeSlot {
  startMinute: number;
  endMinute: number;
}

export interface CalendarTime {
  startMinute?: number | null;
  endMinute?: number | null;
}

export interface Task extends CalendarTime {
  startDay?: string | null;
  predecessorIds?: number[];
  blockedBy?: { id: number; title: string }[];
  completedWithOpenChildren?: boolean;
  cycleId?: number | null;
  id: number;
  title: string;
  notes?: string | null;
  priority: "low" | "normal" | "high";
  tag?: string | null;
  dueDay?: string | null;
  projectId?: number | null;
  /** 挂了上级任务时，项目与里程碑继承自父任务 */
  project?: (ProjectRef & { status?: ProjectStatus }) | null;
  milestoneId?: number | null;
  milestone?: { id: number; title: string } | null;
  /** 上级任务；为空即顶层任务 */
  parentId?: number | null;
  parent?: { id: number; title: string } | null;
  stage?: TaskStage;
  /** 子任务计数（列表接口附带） */
  subTotal?: number;
  subDone?: number;
  doneAt?: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface ProjectTransferImpact {
  expected: string;
  affected: number;
  innerLinks: number;
  broken: {
    before: { id: number; title: string };
    after: { id: number; title: string };
  }[];
}

/** GET /tasks/calendar 响应：可见日期范围内的任务 + 未完成的逾期任务 */
export interface TaskCalendar {
  month: string;
  today: string;
  bounds: { start: string; end: string };
  tasks: Task[];
  overdueOpen: Pick<Task, "id" | "title" | "dueDay" | "updatedAt">[];
}

export interface CalendarEvent extends CalendarTime {
  updatedAt?: string;
  id: number;
  title: string;
  kind: "meeting" | "appointment" | "trip" | "other";
  startDay: string;
  endDay: string | null;
  note: string | null;
  projectId: number | null;
  project: ProjectRef | null;
}

export interface TaskRecurrence {
  id: number;
  title: string;
  notes: string | null;
  priority: "low" | "normal" | "high";
  tag: string | null;
  projectId: number | null;
  project: ProjectRef | null;
  milestoneId: number | null;
  milestone: { id: number; title: string } | null;
  cadence: "daily" | "weekly" | "monthly";
  catchUp: "all" | "latest" | "skip";
  interval: number;
  nextDay: string;
  active: boolean;
}

/** 健康记录：一天一行（weightKg 由后端从 weightGrams 换算） */
export interface HealthLog {
  id: number;
  day: string;
  weightKg?: number | null;
  weightGrams?: number | null;
  exerciseMinutes?: number | null;
  exerciseKind?: string | null;
  sleepMinutes?: number | null;
  sleepWindow?: string | null;
  deepSleepPct?: number | null;
  source?: string;
  updatedAt?: string;
}

/** 健康数据源配置（单行） */
export interface HealthSource {
  id: number;
  url?: string | null;
  weightPath?: string | null;
  exercisePath?: string | null;
  sleepPath?: string | null;
  deepSleepPath?: string | null;
  enabled: boolean;
  lastFetchedAt?: string | null;
  lastError?: string | null;
}

export interface HabitItem {
  id: number;
  name: string;
  emoji: string;
  accent: string;
  cadence: "daily" | "weekly";
  weeklyGoal?: number | null;
  checkedToday: boolean;
  streak: number;
  weekCount: number;
  monthCount: number;
  /** 近 28 天打卡日（降序） */
  recentDays: string[];
}

export interface LedgerEntry {
  id: number;
  kind: "expense" | "income";
  cents: number;
  category: string;
  memo?: string | null;
  spentOn: string;
  externalId?: string | null;
  projectId?: number | null;
  project?: ProjectRef | null;
  createdAt: string;
}

export interface CategoryShare {
  category: string;
  cents: number;
  yuan: number;
  share: number;
}

export interface TrendPoint {
  month: string;
  incomeYuan: number;
  expenseYuan: number;
}

export interface LedgerSummary {
  month: string;
  incomeYuan: number;
  expenseYuan: number;
  balanceYuan: number;
  byCategory: CategoryShare[];
  trend: TrendPoint[];
  categories: { expense: readonly string[]; income: readonly string[] };
}

export interface DiaryEntry {
  id: number;
  day: string;
  mood?: "great" | "good" | "meh" | "low" | "awful" | null;
  heading?: string | null;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export interface Goal {
  requiresEvidence?: boolean;
  objective?: string | null;
  id: number;
  title: string;
  why?: string | null;
  targetValue: number;
  progressValue: number;
  baseline?: number | null;
  precision?: number;
  unit?: string | null;
  deadline?: string | null;
  stage: "active" | "done" | "archived";
  createdAt: string;
  doneAt?: string | null;
  progressHistory?: GoalProgress[];
}

export interface GoalProgress {
  id: number;
  delta: number;
  valueAfter: number;
  source: "bump" | "manual" | "tasks" | "reading";
  createdAt: string;
}

export type EntityType = "project" | "task" | "goal" | "note" | "contact";

export interface EntityLink {
  id: number;
  type: EntityType;
  entityId: number;
  title: string;
  subtitle: string | null;
  route: string;
  relation: "related" | "blocks";
  direction: "incoming" | "outgoing";
  beforeId?: number;
  afterId?: number;
}

export interface OverviewToday {
  tasks: {
    dueToday: number;
    openCount: number;
    doneToday: number;
    overdueCount: number;
    topOpen: (Task & {questionId?:number|null;trialId?:number|null;completedParents?:{id:number;title:string}[]})[];
  };
  habits: {
    total: number;
    doneToday: number;
    items: {
      id: number;
      name: string;
      emoji: string;
      accent: string;
      cadence: "daily" | "weekly";
      weeklyGoal?: number | null;
      checkedToday: boolean;
    }[];
  };
  ledger: {
    monthExpenseYuan: number;
    monthIncomeYuan: number;
    todayExpenseYuan: number;
  };
  diary: { id: number; day: string; mood?: string | null; heading?: string | null; body: string } | null;
  goals: {
    requiresEvidence?: boolean;
    id: number;
    title: string;
    current: number;
    target: number;
    baseline?: number | null;
    precision?: number;
    unit?: string | null;
    deadline?: string | null;
    percent: number;
  }[];
  monitors: {
    activeCount: number;
    alerts: {
      id: number;
      name: string;
      emoji: string;
      value: number;
      targetValue: number;
      unit?: string | null;
      reason: string;
    }[];
  };
  /** LifeOS 补充模块聚合：到期提醒 / 收件箱 / 进行中项目 */
  lifeos: {
    renewalsExpiring: { id: number; name: string; category: string; dueDay: string }[];
    inboxNotes: number;
    projects: { id: number; name: string; status: string; nextAction: string | null; goals?:{id:number;title:string}[];nextTask?:(CalendarTime&{id:number;title:string;doneAt:string|null;blocked:boolean})|null }[];
  };
  /** 健康摘要：今日记录 + 本周运动达成 */
  health: {
    today: {
      weightKg?: number | null;
      exerciseMinutes?: number | null;
      exerciseKind?: string | null;
      sleepMinutes?: number | null;
    } | null;
    weekExerciseMinutes: number;
    weekExerciseGoal: number;
    loggedDays: number;
  };
  /** 联系人提醒：14 天内生日 + 逾期未联系 */
  contacts: {
    birthdays: { id: number; name: string; daysLeft: number }[];
    overdue: { id: number; name: string; daysSinceContact: number | null }[];
  };
}

/* ---------------- 监控 ---------------- */

export type MonitorSignal = "buy" | "watch" | "high" | "none" | "empty";

export interface MonitorAdvice {
  signal: MonitorSignal;
  label: string;
  reason: string;
  trend: "up" | "down" | "flat" | "unknown";
}

export interface MonitorPoint {
  value: number;
  takenAt: string;
}

export interface BuiltinSource {
  key: string;
  name: string;
  unit: string;
  emoji: string;
  credit: string;
}

export interface MonitorItem {
  id: number;
  name: string;
  emoji: string;
  unit?: string | null;
  rule: "below" | "above";
  targetValue?: number | null;
  source: "manual" | "url" | "builtin";
  fetchUrl?: string | null;
  fetchPath?: string | null;
  fetchHeaders?: string | null;
  intervalMin: number;
  status: "active" | "paused";
  lastFetchedAt?: string | null;
  lastError?: string | null;
  note?: string | null;
  currentValue?: number | null;
  lastRecordAt?: string | null;
  spark: MonitorPoint[];
  advice: MonitorAdvice;
}

export interface MonitorHistory {
  samples: { id: number; value: number; takenAt: string; source: string; memo?: string | null }[];
  stats: { count: number; current?: number | null; min?: number | null; max?: number | null; avg?: number | null };
  advice: MonitorAdvice;
}

// ---------- LifeOS 补充模块 ----------

export type ProjectStatus = "idea" | "active" | "paused" | "done" | "archived";

export interface Project {
  createdAt: string;
  id: number;
  name: string;
  status: ProjectStatus;
  nextAction: string | null;
  dueDay: string | null;
  entryUrl: string | null;
  note: string | null;
  /** 任务进度按末级任务计算 */
  taskTotal: number;
  taskDone: number;
  taskOpen: number;
  /** 未完成且 stage=doing */
  doingCount: number;
  /** 0–100；没有任务时为 0 */
  progress: number;
  milestoneTotal: number;
  milestoneDone: number;
  openTaskCount?: number;
  attention?: { blocked: number; nextMilestone: string | null; idleDays: number; lastCompletionDay: string | null };
  incomeYuan: number;
  expenseYuan: number;
  profitYuan: number;
}

/** 里程碑（项目内的阶段）：进度 = 其下任务（含子任务）完成占比 */
export interface Milestone {
  createdAt: string;
  id: number;
  projectId: number;
  title: string;
  dueDay: string | null;
  note: string | null;
  sortOrder: number;
  doneAt: string | null;
  predecessorId?: number | null;
  predecessor?: { id: number; title: string } | null;
  taskTotal: number;
  taskDone: number;
  taskOpen: number;
  percent: number;
}

export type CycleSnapshot = Pick<Task, "id" | "title" | "doneAt" | "dueDay" | "parent" | "milestone"> & {
  createdAt?: string;
  reason?: string;
  destination?: {name:string;startDay:string;endDay:string} | null;
};
export interface Cycle {
  id: number;
  name: string;
  goal: string;
  startDay: string;
  endDay: string;
  closedAt: string | null;
  snapshot: CycleSnapshot[] | null;
  opening?: {recordedAt:string;tasks:{id:number;title:string;createdAt:string}[]};
  corrections?: {taskId:number;title:string;at:string;from:string;to:string}[];
}

/** GET /projects/:id 响应：项目工作区所需的全部数据 */
export interface ProjectDetail {
  nextTaskId?:number|null;
  cycles: Cycle[];
  project: Project;
  milestones: Milestone[];
  /** 项目下全部任务（顶层 + 子任务），前端据此组树 / 看板 */
  tasks: Task[];
  entries: LedgerEntry[];
}

export interface Note {
  outcomeRecord?:boolean;
  reportKey?: string | null;
  id: number;
  title: string;
  body: string;
  tags: string | null;
  inbox: boolean;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export type RenewalCategory = "domain" | "cert" | "subscription" | "contract" | "account" | "other";

export interface Renewal {
  createdAt: string;
  id: number;
  name: string;
  category: RenewalCategory;
  category_label: string;
  dueDay: string;
  remindDaysBefore: number;
  cycleDays: number | null;
  calendarPeriod?: "month" | "year" | null;
  note: string | null;
  daysLeft: number;
  expiring: boolean;
  overdue: boolean;
}

export type LeadStatus = "open" | "won" | "lost";

export interface Lead {
  id: number;
  name: string;
  source: string | null;
  projectId: number | null;
  projectName: string | null;
  lastTouchDay: string | null;
  nextAction: string | null;
  amountYuan: number | null;
  status: LeadStatus;
  status_label: string;
  note: string | null;
}

/** 备份设置（单行） */
export interface BackupSetting {
  id: number;
  dir: string | null;
  enabled: boolean;
  keepCount: number;
  lastRunAt?: string | null;
  lastError?: string | null;
  lastFilePath?: string | null;
}

/** 联系人（人际关系） */
export interface Contact {
  id: number;
  name: string;
  relation: string;
  phone: string | null;
  email: string | null;
  wechat: string | null;
  birthday: string | null;
  contactFreqDays: number | null;
  lastContactDay: string | null;
  daysSinceContact: number | null;
  daysToBirthday: number | null;
  overdueContact: boolean;
  note: string | null;
  pinned: boolean;
  interactionCount: number;
}

export interface ContactInteraction {
  id: number;
  contactId: number;
  day: string;
  kind: string;
  summary: string | null;
  createdAt: string;
}

export interface ContactDetail {
  contact: Contact;
  interactions: ContactInteraction[];
}

export interface ContactReminders {
  birthdays: { id: number; name: string; relation: string; birthday: string; daysLeft: number }[];
  overdue: { id: number; name: string; relation: string; daysSinceContact: number | null; freqDays: number }[];
}

/** 全局搜索命中 */
export interface SearchHit {
  type: string;
  label: string;
  id: number;
  title: string;
  subtitle: string | null;
  route: string;
}

export interface SearchResult {
  q: string;
  total: number;
  groups: { type: string; label: string; items: SearchHit[] }[];
}

export type QuarterMeasurement={id:number;createdAt:string;valueAfter:number;source:string};
export type QuarterResult={
  version?:string; history?:{id:number;createdAt:string;title:string}[];
  id:number; title:string; created:boolean; changed:boolean;
  opening:QuarterMeasurement|null; last:QuarterMeasurement|null;
  records:{id:number;kind:string;seconds:number|null}[];
};
export interface WeeklyReport {
  actions?: {
    id: number; title: string; doneAt: string | null;
    project?: { id: number; name: string; status: string } | null;
    next?: { id: number; title: string } | null;
  }[];
  currentPeriod:string;
  activity:{
    quarter?:QuarterResult[];
    results?: Array<{ id:number; title:string; archived?:boolean; plan:string; projects:{id:number; name:string}[];
      records:{id:number;kind:"work"|"feedback"|"confirm"|"obstacle"|"resolution";text:string;resolved?:boolean;carried?:boolean}[] }>;
    projects?: Array<{id:number; name:string; tasks:{id:number; title:string}[]; goals:{id:number; title:string; delta:number}[]}>;
    seconds:number;
    events:Array<{kind:"task"|"note"|"focus"|"goal";title:string;at:string;route:string;seconds?:number;
      measurement?: { value: number; currentTarget: number; unit: string | null }}>;
    areas:Array<{id:number;title:string;seconds:number}>;
  };
  periodKey: string;
  kind: "weekly" | "monthly" | "quarterly" | "yearly";
  bounds: { start: string; end: string };
  tasks: { done: number; created: number; overdue: number; backlog?: { opening:number; added:number; closing:number } };
  habits: { checkCount: number; items: Array<{ name: string; emoji: string; weekCount: number; archived?: boolean }> };
  ledger: { incomeYuan: number; expenseYuan: number; balanceYuan: number };
  notes: { created: number };
  health: {
    loggedDays: number;
    exerciseMinutes: number;
    exerciseDays: number;
    avgSleepMinutes: number | null;
    weightStartKg: number | null;
    weightEndKg: number | null;
  };
  monitors: {
    buyAlerts: Array<{
      id: number;
      name: string;
      emoji: string;
      value: number | null;
      targetValue: number | null;
      unit: string | null;
      reason: string;
    }>;
  };
  reflection: { id: number; content: string; updatedAt:string } | null;
}

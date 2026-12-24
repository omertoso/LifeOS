/** 循环任务：每天 / 每周指定星期几 / 每月某日 */
export const RECURRENCE_FREQS = ["daily", "weekly", "monthly"] as const;
export type RecurrenceFreq = (typeof RECURRENCE_FREQS)[number];

export const RECURRENCE_FREQ_LABEL: Record<RecurrenceFreq, string> = {
  daily: "每天",
  weekly: "每周",
  monthly: "每月",
};

/** 周一 = 1 … 周日 = 7（与日历网格一致） */
export const WEEKDAY_LABELS = ["一", "二", "三", "四", "五", "六", "日"] as const;

export interface RecurrenceRule {
  freq: RecurrenceFreq;
  /** 仅 weekly 使用；ISO 星期 1..7，升序去重 */
  weekdays: number[];
  /** 仅 monthly 使用；1..31，遇短月取当月最后一天 */
  monthDay: number | null;
  /** YYYY-MM-DD，不早于这一天 */
  startDay: string;
  /** YYYY-MM-DD，含当天；null = 永不结束 */
  endDay: string | null;
}

function parseDay(day: string): [number, number, number] {
  return day.split("-").map(Number) as [number, number, number];
}

function fmt(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function daysInMonth(y: number, m: number): number {
  return new Date(y, m, 0).getDate();
}

/** ISO 星期：周一 1 … 周日 7 */
export function isoWeekday(day: string): number {
  const [y, m, d] = parseDay(day);
  return new Date(y, m - 1, d).getDay() || 7;
}

/** 按本地日历加天数（不按 24 小时累加，避开夏令时） */
export function shiftDay(day: string, delta: number): string {
  const [y, m, d] = parseDay(day);
  const dt = new Date(y, m - 1, d + delta);
  return fmt(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
}

export function normalizeRecurrenceRule(rule: Omit<RecurrenceRule, "weekdays"> & { weekdays?: number[] }): RecurrenceRule {
  const weekdays = [...new Set(rule.weekdays ?? [])].filter((n) => Number.isInteger(n) && n >= 1 && n <= 7).sort((a, b) => a - b);
  return {
    freq: rule.freq,
    weekdays: rule.freq === "weekly" ? weekdays : [],
    monthDay: rule.freq === "monthly" ? rule.monthDay : null,
    startDay: rule.startDay,
    endDay: rule.endDay ?? null,
  };
}

export function sameRecurrenceRule(a: RecurrenceRule, b: RecurrenceRule): boolean {
  const x = normalizeRecurrenceRule(a);
  const y = normalizeRecurrenceRule(b);
  return (
    x.freq === y.freq &&
    x.monthDay === y.monthDay &&
    x.startDay === y.startDay &&
    x.endDay === y.endDay &&
    x.weekdays.length === y.weekdays.length &&
    x.weekdays.every((v, i) => v === y.weekdays[i])
  );
}

function matchesMonthDay(day: string, monthDay: number): boolean {
  const [y, m, d] = parseDay(day);
  return d === Math.min(monthDay, daysInMonth(y, m));
}

export function recurrenceMatches(rule: RecurrenceRule, day: string): boolean {
  if (day < rule.startDay) return false;
  if (rule.endDay && day > rule.endDay) return false;
  if (rule.freq === "daily") return true;
  if (rule.freq === "weekly") return rule.weekdays.includes(isoWeekday(day));
  return rule.monthDay != null && matchesMonthDay(day, rule.monthDay);
}

/** 不早于 from 的下一次执行日；没有则 null */
export function firstOccurrenceOnOrAfter(rule: RecurrenceRule, from: string): string | null {
  const start = from > rule.startDay ? from : rule.startDay;
  if (rule.endDay && start > rule.endDay) return null;

  if (rule.freq === "daily") return start;

  if (rule.freq === "weekly") {
    if (rule.weekdays.length === 0) return null;
    for (let i = 0; i < 7; i++) {
      const day = shiftDay(start, i);
      if (rule.endDay && day > rule.endDay) return null;
      if (rule.weekdays.includes(isoWeekday(day))) return day;
    }
    return null;
  }

  if (rule.monthDay == null) return null;
  let [y, m] = parseDay(start);
  for (let i = 0; i < 24; i++) {
    const candidate = fmt(y, m, Math.min(rule.monthDay, daysInMonth(y, m)));
    if (candidate >= start && candidate >= rule.startDay) {
      if (rule.endDay && candidate > rule.endDay) return null;
      return candidate;
    }
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return null;
}

/** 严格晚于 after 的下一次执行日 */
export function nextOccurrenceAfter(rule: RecurrenceRule, after: string): string | null {
  return firstOccurrenceOnOrAfter(rule, shiftDay(after, 1));
}

/** 闭区间 [from, to] 内的全部执行日 */
export function occurrencesBetween(rule: RecurrenceRule, from: string, to: string): string[] {
  const first = from > rule.startDay ? from : rule.startDay;
  const last = rule.endDay && rule.endDay < to ? rule.endDay : to;
  if (first > last) return [];
  const out: string[] = [];
  for (let day = first; day <= last; day = shiftDay(day, 1)) {
    if (recurrenceMatches(rule, day)) out.push(day);
  }
  return out;
}

/** 新建 / 重新安排时的下一次执行日：从今天与开始日的较晚者算起 */
export function nextDueFromToday(rule: RecurrenceRule, today: string): string | null {
  return firstOccurrenceOnOrAfter(rule, today > rule.startDay ? today : rule.startDay);
}

/** 任务列表 / 表单里的简短重复说明，如「每周三」「每月 15 日」 */
export function recurrenceLabel(rule: RecurrenceRule): string {
  if (rule.freq === "daily") return "每天";
  if (rule.freq === "weekly") {
    return `每${rule.weekdays.map((w) => `周${WEEKDAY_LABELS[w - 1] ?? ""}`).join("、")}`;
  }
  return `每月 ${rule.monthDay ?? 1} 日`;
}

/** 某天是周几（中文），如「周三」 */
export function weekdayLabel(day: string): string {
  return `周${WEEKDAY_LABELS[isoWeekday(day) - 1]}`;
}

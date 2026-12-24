import type { TaskRecurrence } from "@prisma/client";
import { normalizeRecurrenceRule, type RecurrenceRule } from "@lifeos/shared";

export function ruleFromRow(row: TaskRecurrence): RecurrenceRule {
  return normalizeRecurrenceRule({
    freq: row.freq as RecurrenceRule["freq"],
    weekdays: row.weekdays ? row.weekdays.split(",").map(Number) : [],
    monthDay: row.monthDay,
    startDay: row.startDay,
    endDay: row.endDay,
  });
}

export function ruleToData(rule: RecurrenceRule) {
  const r = normalizeRecurrenceRule(rule);
  return {
    freq: r.freq,
    weekdays: r.freq === "weekly" ? r.weekdays.join(",") : null,
    monthDay: r.freq === "monthly" ? r.monthDay : null,
    startDay: r.startDay,
    endDay: r.endDay,
  };
}

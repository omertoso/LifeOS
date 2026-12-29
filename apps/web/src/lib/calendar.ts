import dayjs from "dayjs";
import type { CalendarTime, TimeSlot } from "./types";

export type CalendarView = "month" | "week";
export const weekdays = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
export const dateKey = (date: dayjs.Dayjs) => date.format("YYYY-MM-DD");

export function calendarDays(date: dayjs.Dayjs, view: CalendarView) {
  const base = view === "month" ? date.startOf("month") : date.startOf("day");
  const start = base.subtract((base.day() + 6) % 7, "day");
  return Array.from({ length: view === "month" ? 42 : 7 }, (_, i) => start.add(i, "day"));
}

export function calendarQueries(days: dayjs.Dayjs[], showTaskRanges = false) {
  const search = "?from=" + dateKey(days[0]!) + "&to=" + dateKey(days[days.length - 1]!);
  const taskSearch = search + (showTaskRanges ? "&taskDisplay=range" : "");
  return [
    { key: ["tasks-calendar", taskSearch], url: "/tasks/calendar" + taskSearch },
    { key: ["calendar-events", search], url: "/calendar-events" + search },
  ] as const;
}

export function clockTime(minute: number) {
  return String(Math.floor(minute / 60)).padStart(2, "0") + ":" + String(minute % 60).padStart(2, "0");
}

export function timeSlot(item?: CalendarTime | null): TimeSlot | null {
  if (item?.startMinute == null || item.endMinute == null) return null;
  return { startMinute: item.startMinute, endMinute: item.endMinute };
}

export function timeLabel(item: CalendarTime) {
  const slot = timeSlot(item);
  return slot ? clockTime(slot.startMinute) + "–" + clockTime(slot.endMinute) : "";
}

export const allDay = { startMinute: null, endMinute: null };

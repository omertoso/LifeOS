import dayjs from "dayjs";
import { useQueries } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import "../styles/discovery.css";

type Holiday = { name: string; date: string; isOffDay: boolean };
export function useHolidays(start: string, end: string) {
  const years = [...new Set([start.slice(0, 4), end.slice(0, 4)])];
  const results = useQueries({
    queries: years.map((year) => ({
      queryKey: ["holidays", year],
      queryFn: () => api.get<{ items: Holiday[]; stale: boolean }>("/discovery/holidays/" + year),
      staleTime: 12 * 3600000,
      retry: false,
    })),
  });
  const list = results.flatMap((q) => q.data?.items ?? []);
  return {
    list,
    byDay: new Map(list.map((h) => [h.date, h])),
    missing: results.filter((q) => q.isError).map((q) => years[results.indexOf(q)]),
    loading: results.some((q) => q.isLoading),
    stale: results.some((q) => q.data?.stale),
  };
}
export type Holidays = ReturnType<typeof useHolidays>;
export function DayFlag({ item }: { item?: Holiday }) {
  return item ? (
    <small
      className={"disc-day " + (item.isOffDay ? "off" : "work")}
      title={item.name + (item.isOffDay ? "放假" : "补班")}
    >
      {item.isOffDay ? "休" : "班"}
    </small>
  ) : null;
}
export function upcoming(list: Holiday[], day: string) {
  const entries = list.filter((h) => h.isOffDay && h.date >= day);
  const first = entries[0];
  if (!first) return null;
  let count = 1;
  while (entries[count]?.name === first.name && dayjs(entries[count]?.date).diff(first.date, "day") === count)
    count++;
  const left = dayjs(first.date).diff(day, "day");
  return {
    date: first.date,
    label:
      left === 0
        ? first.name + "假期 · 还剩 " + count + " 天"
        : first.name + "还有 " + left + " 天 · 连休 " + count + " 天",
  };
}
export function MonthStrip({ holidays, focus, today }: { holidays: Holidays; focus: string; today: string }) {
  const first = dayjs(focus).startOf("month");
  const workdays = Array.from({ length: first.daysInMonth() }, (_, i) => first.add(i, "day")).filter((d) => {
    const item = holidays.byDay.get(d.format("YYYY-MM-DD"));
    return item ? !item.isOffDay : d.day() !== 0 && d.day() !== 6;
  }).length;
  const month = focus.slice(0, 7);
  const found = holidays.list.filter((h) => h.date.startsWith(month));
  const next = upcoming(
    holidays.list.filter((h) => h.date >= month + "-01"),
    today,
  );
  const annual = holidays.list.filter((h) => h.date.startsWith(focus.slice(0, 4)));
  const groups: Holiday[][] = [];
  for (const item of annual.filter((h) => h.isOffDay)) {
    const latest = groups.at(-1);
    if (latest && dayjs(item.date).diff(latest.at(-1)!.date, "day") === 1 && item.name === latest[0]!.name)
      latest.push(item);
    else groups.push([item]);
  }
  const yearStart = first.startOf("year");
  const working = Array.from({ length: yearStart.add(1, "year").diff(yearStart, "day") }, (_, i) =>
    yearStart.add(i, "day"),
  ).filter((day) => !(holidays.byDay.get(day.format("YYYY-MM-DD"))?.isOffDay ?? [0, 6].includes(day.day())));
  const known = holidays.list.some((h) => h.date.startsWith(focus.slice(0, 4)));
  return (
    <div className="disc-month">
      <strong>
        {first.month() + 1} 月 · {known ? workdays + " 个工作日" : holidays.loading ? "同步中" : "假期安排暂不可用"}
      </strong>
      {known && next && month >= today.slice(0, 7) && (
        <Link to={"/calendar?date=" + next.date}>{next.label} ↗</Link>
      )}
      {found
        .filter((h) => !h.isOffDay)
        .map((h) => (
          <Link key={h.date} to={"/calendar?date=" + h.date + "&view=week"}>
            {h.name}补班 · {dayjs(h.date).format("M/D")}
          </Link>
        ))}
      {known && (
        <details className="disc-year" key={focus}>
          <summary>全年假期与调休</summary>
          <div>
            <strong>
              {first.year()} 年 · {working.length} 个工作日 ·{" "}
              {yearStart.add(1, "year").diff(yearStart, "day") - working.length} 个休息日
            </strong>
            {groups.map((group) => {
              const start = group[0]!,
                end = group.at(-1)!;
              const swaps = annual.filter((h) => !h.isOffDay && h.name === start.name);
              // Only suggest leave that also bridges a weekend. Never count a makeup workday as free.
              const split = working.findIndex((d) => d.isAfter(end.date));
              const hints = [1, 2].flatMap((days) =>
                [split - days, split].flatMap((index) => {
                  if (index < 1 || !working[index + days]) return [];
                  const left = working[index - 1]!,
                    right = working[index + days]!;
                  const n = right.diff(left, "day") - 1;
                  const dates = working.slice(index, index + days);
                  if (n <= group.length + days || dates[0]!.isBefore(today, "day")) return [];
                  return [{ day: dates.map((d) => d.format("M/D")).join("、"), n }];
                }),
              );
              return (
                <Link key={start.date} to={"/calendar?date=" + start.date}>
                  <b>{start.name}</b>
                  <span>
                    {dayjs(start.date).format("M/D")}
                    {group.length > 1 ? " – " + dayjs(end.date).format("M/D") : ""} · {group.length} 天
                  </span>
                  <span>
                    {swaps.length ? "补班 " + swaps.map((h) => dayjs(h.date).format("M/D")).join("、") : "无需补班"}
                  </span>
                  <span>{hints[0] ? "请 " + hints[0].day + " 可连休 " + hints[0].n + " 天" : ""}</span>
                </Link>
              );
            })}
          </div>
        </details>
      )}
      {holidays.stale && <small>使用上次同步结果</small>}
      <a target="_blank" rel="noreferrer" href="https://github.com/NateScarlet/holiday-cn">
        中国节假日 ↗
      </a>
    </div>
  );
}

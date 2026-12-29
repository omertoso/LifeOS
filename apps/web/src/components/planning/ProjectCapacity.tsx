import { WeekDecision, DecisionHistory, type DecisionRecord } from "./WeekDecision";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { timeSlot } from "../../lib/calendar";
import { duration } from "../../lib/duration";
import { readLocal } from "../../lib/local";
import type { CalendarTime } from "../../lib/types";
import { Button } from "../ui";
import { QueryError } from "../ui/query-error";
import type { CapacityArea } from "./WeekCapacity";

type Work = CalendarTime & { id: number; title: string; dueDay: string; blocked: boolean };
type Project = {
  revision: string;
  id: number;
  name: string;
  goals: { id: number; title: string }[];
  quarters?: { period: string; entries: {id: number; goalId: number | null; action: string}[] }[];
  areas: number[];
  tasks: Work[];
};
const time = (value: number) => duration(value * 60);

function estimate(task: Work, values: Record<number, number>) {
  const minutes = values[task.id];
  if (Number.isSafeInteger(minutes) && minutes! > 0) return minutes!;
  const slot = timeSlot(task);
  return slot && slot.endMinute > slot.startMinute ? slot.endMinute - slot.startMinute : null;
}

// Keep the longest open interval for the current date. Adjacent slots do not overlap.
function conflicts(tasks: Work[]) {
  const ids = new Set<number>();
  const slots = tasks
    .flatMap((t) => {
      const slot = timeSlot(t);
      return slot && slot.endMinute > slot.startMinute ? [{ ...slot, id: t.id, day: t.dueDay }] : [];
    })
    .sort((a, b) => a.day.localeCompare(b.day) || a.startMinute - b.startMinute);
  let open: (typeof slots)[number] | undefined;
  for (const slot of slots) {
    if (open && open.day === slot.day && open.endMinute > slot.startMinute) {
      ids.add(open.id);
      ids.add(slot.id);
    }
    if (!open || open.day !== slot.day || slot.endMinute > open.endMinute) open = slot;
  }
  return ids;
}

export function ProjectCapacity({
  monday,
  areas,
  available,
}: {
  monday: string;
  areas: CapacityArea[];
  available: number | null;
}) {
  const [skip, setSkip] = useState<number[]>([]);
  const query = useQuery({
    queryKey: ["tasks", "week-projects", monday],
    queryFn: () =>
      api.get<{ monday: string; decisions?: DecisionRecord[]; projects: Project[] }>("/workbench/week-projects"),
    staleTime: 0,
  });
  if (query.isError) return <QueryError retry={query.refetch} />;
  if (!query.data) return <small>正在读取本周项目…</small>;
  if (query.data.monday !== monday) return <small>周次已变化，请刷新页面。</small>;
  const decisions = query.data.decisions ?? [];
  if (!query.data.projects.length)
    return (
      <>
        <small>本周没有待交付的项目任务。</small>
        <DecisionHistory rows={decisions} />
      </>
    );
  const values = readLocal<Record<number, number>>("planning.estimates", {});
  const names = new Map(areas.map((a) => [a.id, a.title]));
  const projects = query.data.projects
    .map((p) => {
      const tasks = p.tasks.map((t) => ({ ...t, minutes: estimate(t, values) }));
      const ready = tasks.filter((t) => !t.blocked);
      return {
        ...p,
        tasks,
        minutes: ready.reduce((sum, t) => sum + (t.minutes ?? 0), 0),
        missing: ready.filter((t) => t.minutes === null).length,
        blocked: tasks.length - ready.length,
      };
    })
    .sort((a, b) => b.minutes - a.minutes);
  const kept = projects.filter((p) => !skip.includes(p.id));
  const overlap = conflicts(kept.flatMap((p) => p.tasks.filter((t) => !t.blocked)));
  const total = kept.reduce((sum, p) => sum + p.minutes, 0);
  const missing = kept.reduce((sum, p) => sum + p.missing, 0);
  const blocked = kept.reduce((sum, p) => sum + p.blocked, 0);
  const remaining = available == null || available < 0 ? null : available - total;
  return (
    <section className="grid gap-2 border-y py-3 min-w-0" aria-label="本周项目取舍">
      <div className="desk-tools">
        <strong>项目取舍</strong>
        {skip.length > 0 && (
          <Button size="sm" onClick={() => setSkip([])}>
            重置试算
          </Button>
        )}
      </div>
      <div className="desk-tools" aria-live="polite">
        <span>已知估时 {time(total)}</span>
        {remaining !== null && (
          <strong>{remaining < 0 ? "至少超出 " + time(-remaining) : "扣除已知估时后剩 " + time(remaining)}</strong>
        )}
        {!!overlap.size && <strong>{overlap.size} 项时段重叠</strong>}
        {!!missing && <span>{missing} 项未估时</span>}
        {!!blocked && <span>{blocked} 项受阻</span>}
      </div>
      <small>
        只算本周到期、尚未完成且前置已完成的末级任务。优先用本机估时，其次用日历时段。共享项目只计一次，和领域预算分开对照。
      </small>
      <small>取消勾选可预览推迟整个项目的影响，不改变任务或日期。</small>
      <DecisionHistory rows={decisions} />
      {projects.map((p) => (
        <div key={p.id} className="grid gap-1 min-w-0 break-all py-1">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={!skip.includes(p.id)}
              aria-label={"计入试算 " + p.name}
              onChange={(e) => setSkip(e.target.checked ? skip.filter((id) => id !== p.id) : [...skip, p.id])}
            />
            <strong>{p.name}</strong> {time(p.minutes)}
            {skip.includes(p.id) && <small>暂不计入</small>}
          </label>
          <div className="desk-tools">
            <small>
              {p.areas
                .map((id) => names.get(id))
                .filter(Boolean)
                .join(" · ") || "未关联活跃领域"}
            </small>
            {p.goals.length ? (
              p.goals.map((g) => (
                <Link key={g.id} to={"/goals?focus=" + g.id}>
                  KR #{g.id} · {g.title} ↗
                </Link>
              ))
            ) : (
              <small>无进行中 KR</small>
            )}
          </div>
          {p.quarters?.map(({period, entries}) => (
            <div className="desk-tools text-sm" key={period}>
              <small>{period}</small>
              {p.goals.map(g => {
                const record = entries.find(e => e.goalId === g.id);
                return record ? (
                  <Link key={g.id} to={"/notes?note="+record.id} title={g.title+" · 查看决定依据"}>
                    KR #{g.id} · {record.action === "结束" ? "已结束" : record.action} ↗
                  </Link>
                ) : (
                  <Link key={g.id} to={"/goals?focus="+g.id} title={g.title+" · 查看季度项目"}>
                    KR #{g.id} · 未记录承诺 →
                  </Link>
                );
              })}
              {entries.filter(e => !p.goals.some(g=>g.id===e.goalId)).map(e => (
                <Link key={"history-"+e.id} to={"/notes?note="+e.id}>
                  历史{e.goalId ? " KR #"+e.goalId : "关联"} · {e.action} ↗
                </Link>
              ))}
              {!entries.length && !p.goals.length && <small>无季度记录</small>}
            </div>
          ))}
          <details>
            <summary>
              {p.tasks.some((t) => overlap.has(t.id)) ? "时段冲突 · " : ""}本周 {p.tasks.length} 项 · 未估时{" "}
              {p.missing} · 受阻 {p.blocked}
            </summary>
            <div className="grid gap-2 py-2">
              {p.tasks.map((t) => (
                <Link key={t.id} to={"/tasks?focusTask=" + t.id}>
                  {overlap.has(t.id) ? "重叠 · " : ""}
                  {t.dueDay.slice(5)} · {t.title} ·{" "}
                  {t.blocked ? "受阻，未计入" : t.minutes === null ? "未估时" : time(t.minutes)} ↗
                </Link>
              ))}
              <Link to={"/projects/" + p.id}>去项目调整排期 →</Link>
            </div>
          </details>
          <WeekDecision
            name={p.name}
            skipped={skip.includes(p.id)}
            last={decisions.find((d) => d.project === p.id)}
            snapshot={{
              monday,
              project: p.id,
              revision: p.revision,
              previous: decisions.find((d) => d.project === p.id)?.id ?? null,
              minutes: p.minutes,
              missing: p.missing,
              available: available != null && available >= 0 ? available : null,
            }}
          />
        </div>
      ))}
    </section>
  );
}

import { useState } from "react";
import dayjs from "dayjs";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import type { Task, CalendarTime } from "../../lib/types";
import { timeLabel, timeSlot } from "../../lib/calendar";
import { WorkspaceDialog } from "../ui/overlays";
import { Button, Bar, Loading } from "../ui";
import { QueryError } from "../ui/query-error";
import { useDesk } from "../workbench/context";
import { usePersistedState } from "../project/useTaskMutations";
type Item = Pick<
  Task,
  | "id"
  | "title"
  | "project"
  | "dueDay"
  | "startDay"
  | "updatedAt"
  | "priority"
  | "stage"
  | "startMinute"
  | "endMinute"
> & { blocked: number };
type Meeting = CalendarTime & { id: number; title: string; startDay: string; endDay: string | null };
type Changes = { items: { id: number; version: string; startDay: string | null; dueDay: string | null }[] };
export const estimatesKey = "lifeos.planning.estimates";
export function estimate(t: CalendarTime & { id: number }, values: Record<number, number>) {
  const slot = timeSlot(t);
  return values[t.id] ?? (slot ? slot.endMinute - slot.startMinute : 30);
}
export function Agenda({ close, all = false }: { close: () => void; all?: boolean }) {
  const day = dayjs().format("YYYY-MM-DD");
  const [date, choose] = useState(
    dayjs()
      .add(all ? 0 : 1, "day")
      .format("YYYY-MM-DD"),
  );
  const [capacity, budget] = usePersistedState("lifeos.capacity", 360);
  const [minutes, save] = usePersistedState<Record<number, number>>(estimatesKey, {});
  const [stars, pin] = usePersistedState<number[]>("lifeos.priorities." + day, []);
  const [selected, set] = useState<number[]>([]);
  const [undo, remember] = useState<Changes>();
  const [filter, change] = useState(all ? "all" : "today");
  const [search, find] = useState("");
  const qc = useQueryClient(),
    { focus } = useDesk();
  const list = useQuery({
    queryKey: ["tasks", "planning", day],
    staleTime: 0,
    queryFn: () => api.get<{ tasks: Item[]; events: Meeting[] }>("/planning/day?day=" + day),
  });
  const move = useMutation({
    mutationFn: (commands: Changes) => api.post<Changes>("/planning/move", commands),
    onSuccess: async (result, cmd) => {
      remember(cmd === undo ? undefined : result);
      set([]);
      await qc.invalidateQueries();
      toast.success(cmd === undo ? "已撤销排期" : "已调整 " + result.items.length + " 项");
    },
    onError: (e: Error) => {
      toast.error(e.message);
      set([]);
      void list.refetch();
    },
  });
  const tasks = list.data?.tasks ?? [];
  const important = stars.filter((id) => tasks.some((t) => t.id === id && t.dueDay === day));
  const today = tasks.filter((t) => t.dueDay === day);
  const events = list.data?.events ?? [];
  const schedule = [
    ...today.map((t) => ({ ...t, href: "/tasks?focusTask=" + t.id })),
    ...events.map((t) => ({ ...t, href: "/calendar" })),
  ].sort((a, b) => (a.startMinute ?? 1440) - (b.startMinute ?? 1440));
  const slots = schedule.flatMap((t) => {
    const slot = timeSlot(t);
    return slot ? [slot] : [];
  });
  let end = -1,
    conflicts = 0;
  for (const slot of slots) {
    if (slot.startMinute < end) conflicts++;
    end = Math.max(end, slot.endMinute);
  }
  const sum =
    today.reduce((n, t) => n + estimate(t, minutes), 0) +
    events.reduce((n, t) => n + (t.endMinute ?? 0) - (t.startMinute ?? 0), 0);
  function rank(t: Item) {
    return (
      (t.blocked ? 100 : 0) +
      (important.includes(t.id) ? 0 : 10) +
      (t.stage === "doing" ? 0 : 3) +
      (t.priority === "high" ? 0 : t.priority === "low" ? 2 : 1)
    );
  }
  const next = today.filter((t) => !t.blocked).sort((a, b) => rank(a) - rank(b))[0];
  const rows = tasks
    .filter(
      (t) =>
        (filter === "all" ||
          (filter === "today"
            ? t.dueDay === day
            : filter === "overdue"
              ? t.dueDay && t.dueDay < day
              : !t.dueDay)) &&
        [t.title, t.project?.name].join(" ").toLowerCase().includes(search.trim().toLowerCase()),
    )
    .sort((a, b) => rank(a) - rank(b));
  const picked = tasks.filter((t) => selected.includes(t.id));
  function apply() {
    move.mutate({
      items: picked.map((t) => ({
        id: t.id,
        version: t.updatedAt,
        dueDay: date,
        startDay:
          t.startDay && t.dueDay
            ? dayjs(t.startDay)
                .add(dayjs(date).diff(dayjs(t.dueDay), "day"), "day")
                .format("YYYY-MM-DD")
            : null,
      })),
    });
  }
  return (
    <WorkspaceDialog
      open
      title={all ? "跨项目排期" : "今日计划与收尾"}
      width={820}
      footer={null}
      onCancel={() => {
        if (!move.isPending) close();
      }}
    >
      {list.isError ? (
        <QueryError retry={list.refetch} />
      ) : !list.data ? (
        <Loading />
      ) : (
        <div className="desk-stack plan-form">
          <div className="desk-tools">
            <b>今日 {sum} 分钟</b>
            <label>
              预算{" "}
              <input
                type="number"
                className="w-24"
                aria-label="每日预算分钟"
                min={1}
                max={1440}
                value={capacity || ""}
                onChange={(e) => budget(Math.max(0, Math.min(1440, Math.floor(+e.target.value))))}
              />{" "}
              分钟
            </label>
            {sum > capacity && <strong className="plan-warn">超出 {sum - capacity} 分钟</strong>}
            {conflicts > 0 && <strong className="plan-warn">{conflicts} 项时间冲突</strong>}
          </div>
          <Bar value={sum / Math.max(capacity, 1)} />
          {next && (
            <Button
              size="sm"
              onClick={() => {
                close();
                focus(next.id);
              }}
            >
              开始下一项 · {next.title}
            </Button>
          )}
          <details>
            <summary>今日日程 · {schedule.length} 项</summary>
            {schedule.map((t) => (
              <div className="plan-line" key={t.href + "-" + t.id}>
                <small>{timeLabel(t) || "全天"}</small>
                <Link to={t.href}>{t.title}</Link>
              </div>
            ))}
          </details>
          <div className="desk-tools">
            <select
              aria-label="排期范围"
              value={filter}
              onChange={(e) => {
                change(e.target.value);
                set([]);
              }}
            >
              <option value="today">今日待办</option>
              <option value="overdue">逾期</option>
              <option value="none">未排期</option>
              <option value="all">全部进行中项目</option>
            </select>
            <input
              aria-label="搜索排期"
              placeholder="任务或项目"
              value={search}
              onChange={(e) => {
                find(e.target.value);
                set([]);
              }}
            />
            <Button size="sm" onClick={() => set(selected.length ? [] : rows.slice(0, 200).map((t) => t.id))}>
              {selected.length ? "清空选择" : rows.length > 200 ? "选前 200 项" : "全选"}
            </Button>
            {selected.length === 200 && <small role="status">一次最多选择 200 项任务</small>}
          </div>
          <div className="plan-scroll">
            {rows.length === 0 && <small>没有符合条件的待办</small>}
            {rows.map((t) => (
              <div className="plan-line" key={t.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={selected.includes(t.id)}
                    disabled={!selected.includes(t.id) && selected.length >= 200}
                    onChange={(e) =>
                      set(e.target.checked ? [...selected, t.id] : selected.filter((i) => i !== t.id))
                    }
                  />
                  {t.title}
                  <br />
                  <small>
                    {[t.project?.name, t.dueDay, timeLabel(t), t.blocked ? "等待前置任务" : ""]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </label>
                {t.dueDay === day && (
                  <Button
                    size="sm"
                    ariaLabel={"重点 " + t.title}
                    aria-pressed={important.includes(t.id)}
                    disabled={!important.includes(t.id) && important.length >= 3}
                    onClick={() =>
                      pin(important.includes(t.id) ? important.filter((i) => i !== t.id) : [...important, t.id])
                    }
                  >
                    {important.includes(t.id) ? "★" : "☆"}
                  </Button>
                )}
                <input
                  type="number"
                  min={1}
                  max={1440}
                  className="plan-minutes"
                  aria-label={t.title + " 预计分钟"}
                  key={t.id + "-" + (t.startMinute ?? 0)}
                  defaultValue={estimate(t, minutes)}
                  onBlur={(e) => {
                    const n = Math.round(+e.target.value);
                    if (n >= 1 && n <= 1440) save({ ...minutes, [t.id]: n });
                    else e.target.value = String(estimate(t, minutes));
                  }}
                />
                <small>分钟</small>
              </div>
            ))}
          </div>
          <small>★ 最多三件重点。未估时按日历时段或 30 分钟计，偏好保存在本机。</small>
          <div className="desk-tools">
            <input aria-label="批量排期日期" type="date" value={date} onChange={(e) => choose(e.target.value)} />
            <Button
              variant="primary"
              icon={<></>}
              disabled={!picked.length || !date || move.isPending}
              onClick={apply}
            >
              改期 {picked.length} 项
            </Button>
            {undo && (
              <Button disabled={move.isPending} onClick={() => move.mutate(undo)}>
                撤销排期
              </Button>
            )}
            <Link to="/reports">写复盘 →</Link>
          </div>
        </div>
      )}
    </WorkspaceDialog>
  );
}

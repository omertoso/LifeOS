import { ActionMenu, Tooltip, WorkspaceDialog } from "@/components/ui/overlays";
import { Checkbox, TextInput } from "@/components/ui/fields";
import { useMemo, useRef, useState } from "react";
import { LucideLink } from "lucide-react";
import { dayDiff, localDay } from "@lifeos/shared";
import dayjs from "dayjs";
import { useNavigate } from "react-router-dom";
import type { Task, Milestone } from "../../lib/types";
import { buildTaskTree, type TaskNode } from "../../lib/task-tree";
import { Button, Check } from "../ui";
import { datesOf, useSchedule, type Change, type Dates } from "./TimelineEditor";
import "./timeline.css";

const DAY = 36, ROW = 46, DAYS = 28;
const shift = (date: string, n: number) => dayjs(date).add(n, "day").format("YYYY-MM-DD");
type Drag = { task: Task; start: number; at: number; mode: "draw" | "move" | "left" | "right" };
type Draft = { proposed: { task: Task; dates: Dates }[]; skipped: Task[] };
function flatten(nodes: TaskNode[], depth = 0): {task: Task; depth: number}[] {
  return nodes.flatMap(({ task, children }) => [{ task, depth }, ...flatten(children, depth + 1)]);
}

export function TaskTimeline({projectId, tasks, visible, milestones, selected, toggle, complete, edit, schedule, link, milestone, initial}: {
  projectId: number; tasks: Task[]; visible: Task[]; milestones: Milestone[]; selected: Set<number>;
  complete: (task: Task) => void;
  toggle: (task: Task) => void; edit: (task: Task) => void; schedule: (ids: number[]) => void;
  link: (task: Task) => void; milestone: (m: Milestone | null) => void; initial?: string;
}) {
  const today = localDay();
  const navigate = useNavigate();
  const [from, setFrom] = useState(initial ?? shift(today, -2));
  const [weekly, setWeekly] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const go = (date: string) => {
    if (!date || !dayjs(date).isValid()) return;
    setFrom(date);
    scroll.current?.scrollTo({left: 0});
  };
  const save = useSchedule(projectId);
  const [drag, setDrag] = useState<Drag>();
  const [draft, setDraft] = useState<Draft>();
  const [undo, setUndo] = useState<Change[]>();
  const rows = useMemo(() => flatten(buildTaskTree(visible)), [visible]);
  const all = new Map(tasks.map(t => [t.id, t]));
  const step = weekly ? 7 : 1;
  const columns = weekly ? 14 : DAYS;
  const width = DAY * columns;
  const days = Array.from({ length: columns }, (_, i) => shift(from, i * step));
  const until = shift(from, columns * step - 1);
  const x = (date: string) => dayDiff(from, date) * DAY / step;
  const markers = milestones.filter(m => m.dueDay && m.dueDay >= from && m.dueDay <= until);
  const markerDays = days.map((date, index) => markers.filter(m => {
    const offset = dayDiff(from, m.dueDay!);
    return weekly ? Math.floor(offset / step) === index : m.dueDay === date;
  }));
  const setScale = () => {
    if (!weekly) {
      const first = [
        ...visible.flatMap(t => t.dueDay ? [t.startDay ?? t.dueDay] : []),
        ...milestones.flatMap(m => m.dueDay ? [m.dueDay] : []),
      ].sort()[0];
      if (first) go(first);
    }
    setWeekly(!weekly);
  };
  const planned = new Map<number, Dates>();
  const skipped: Task[] = [];
  if (drag) {
    const delta = drag.at - drag.start;
    const group = selected.has(drag.task.id) && (drag.mode === "move" || drag.mode === "draw");
    for (const t of tasks) {
      if (t.id !== drag.task.id && !(group && selected.has(t.id))) continue;
      const old = datesOf(t);
      if (drag.mode === "move" && !old) {
        skipped.push(t);
      } else if (drag.mode === "draw") {
        planned.set(t.id, {startDay: shift(from, Math.min(drag.start,drag.at)), dueDay: shift(from, Math.max(drag.start,drag.at))});
      } else if (!old) {
        continue;
      } else if (drag.mode === "move") {
        planned.set(t.id, { startDay: shift(old.startDay,delta), dueDay: shift(old.dueDay,delta) });
      } else if (drag.mode === "left") {
        planned.set(t.id, { ...old, startDay: shift(from, Math.min(drag.at, dayDiff(from,old.dueDay))) });
      } else {
        planned.set(t.id, { ...old, dueDay: shift(from, Math.max(drag.at,dayDiff(from,old.startDay))) });
      }
    }
  }
  const dates = (t: Task) => planned.get(t.id) ?? datesOf(t);
  const col = (e: React.PointerEvent<HTMLDivElement>) => Math.max(0, Math.min(DAYS-1,
    Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / DAY)));
  const indexes = new Map(rows.map(({task}, i) => [task.id, i]));
  const conflict = (prev: Task, next: Task) => {
    const end = dates(prev)?.dueDay;
    const start = dates(next)?.startDay;
    if (!end || !start) return false;
    if (end !== start) return end > start;
    return prev.endMinute != null && next.startMinute != null && prev.endMinute > next.startMinute;
  };
  const submit = () => {
    if (!draft?.proposed.length) return;
    save.mutate({changes: draft.proposed.map(({task, dates}) => ({
      id: task.id, dates, expectedUpdatedAt: task.updatedAt,
    }))}, {
      onSuccess: ({ versions }) => {
        const byId = new Map(versions.map(row => [row.id, row.updatedAt]));
        setUndo(draft.proposed.map(({task}) => ({
          id: task.id, dates: task.dueDay ? { startDay: task.startDay ?? null, dueDay: task.dueDay } : null,
          expectedUpdatedAt: byId.get(task.id),
        })));
        setDraft(undefined);
      },
    });
  };
  return <section className="timeline">
    <div className="tl-tools">
      <Button size="sm" ariaLabel="前一周" onClick={() => go(shift(from,-7))}>‹</Button>
      <TextInput type="date" aria-label="时间线起点" value={from} onChange={e => go(e.target.value)} />
      <Button size="sm" ariaLabel="后一周" onClick={() => go(shift(from,7))}>›</Button>
      <Button size="sm" onClick={() => go(shift(today,-2))}>今天</Button>
      <Button size="sm" onClick={setScale}>{weekly ? "按天查看" : "按周总览"}</Button>
      <Button size="sm" onClick={() => milestone(null)}>＋ 里程碑</Button>
      {undo && <Button size="sm" disabled={save.isPending} onClick={() => save.mutate({changes: undo}, {
        onSuccess: () => setUndo(undefined),
      })}>撤销上次排期</Button>}
    </div>
    <div className="tl-hint">{drag ? `${planned.size} 项 · ${planned.get(drag.task.id)?.startDay} → ${planned.get(drag.task.id)?.dueDay}`
      : weekly ? `每列一周 · ${from} 至 ${until} · 可通过行内日期调整`
      : "拖动后核对排期 · 缺少具体时间的依赖仅按天比较"}</div>
    {draft && <WorkspaceDialog open title={`核对排期 · ${draft.proposed.length} 项`}
      okText="确认排期" onOk={submit} confirmLoading={save.isPending}
      onCancel={() => { if (!save.isPending) setDraft(undefined); }}>
      <ul className="max-h-64 overflow-auto">
        {draft.proposed.map(({task, dates}) => <li key={task.id}>
          <strong>{task.title}</strong>
          <div>{task.dueDay ? `${task.startDay ?? task.dueDay} 至 ${task.dueDay}` : "未排期"} → {dates.startDay} 至 {dates.dueDay}</div>
        </li>)}
      </ul>
      {draft.skipped.length > 0 && <p>跳过未排期项，可单独设置日期。{draft.skipped.map(t => t.title).join("、")}</p>}
    </WorkspaceDialog>}
    {!rows.length && <p>当前范围没有匹配的任务</p>}
    <div className="tl-scroll" ref={scroll}>
      <div className="tl-table" style={{"--width": width + "px", "--day": DAY + "px", "--row": ROW + "px"} as React.CSSProperties}>
        <div className="tl-line tl-header">
          <b className="tl-name">工作项 · {rows.length}</b>
          <div className="tl-days">
            {days.map(d => <span key={d} data-today={d === today} data-rest={[0,6].includes(dayjs(d).day())}>
              <small>{weekly ? "周" : "日一二三四五六"[dayjs(d).day()]}</small>{weekly || d.endsWith("-01") || d === from ? d.slice(5).replace("-","/") : d.slice(8)}
            </span>)}
          </div>
        </div>
        {markers.length > 0 && <div className="tl-line tl-markers"><b className="tl-name">里程碑</b>
          <div>{days.map((d, index) => {
            const ms = markerDays[index]!;
            if (!ms.length) return null;
            if (ms.length === 1) return <Tooltip key={d} title={ms[0]!.title}>
              <button style={{left:x(d)}} aria-label={ms[0]!.title} onClick={() => milestone(ms[0]!)}>◆</button>
            </Tooltip>;
            return <ActionMenu key={d} menu={{items:ms.map(m=>({
              key:String(m.id), label:m.title, onClick:()=>milestone(m),
            }))}}>
              <button style={{left:x(d)}} aria-label={d + " 里程碑 " + ms.length}>◆{ms.length}</button>
            </ActionMenu>;
          })}</div>
        </div>}
        <div className="tl-body">
          {rows.map(({task:t,depth}) => {
            const r = dates(t);
            const predecessors = (t.predecessorIds ?? []).flatMap(id => all.get(id) ?? []);
            const bad = predecessors.some(prev => conflict(prev, t));
            const waiting = t.doneAt ? [] : t.blockedBy ?? predecessors.filter(prev => !prev.doneAt);
            const outside = r && (r.dueDay < from || r.startDay > until);
            const count = (t.predecessorIds ?? []).length;
            return <div key={t.id} className="tl-line">
              <div className="tl-name" style={{paddingLeft: 7 + depth * 9}}>
                <Checkbox aria-label={"选择 "+t.title} checked={selected.has(t.id)} onChange={() => toggle(t)} />
                <Check taskId={t.id} label={t.title} checked={!!t.doneAt} onChange={() => complete(t)} />
                <button className="tl-title" onClick={() => edit(t)} title={t.title}>{depth > 0 && "↳ "}{t.title}
                  <small>{t.completedWithOpenChildren ? "交付例外" :
                    waiting.length ? `等待 ${waiting.map(prev => prev.title).join("、")}` : t.milestone?.title ?? (t.doneAt ? "已完成" : "")}</small>
                </button>
                {waiting.length > 0 && <ActionMenu menu={{items: waiting.map(prev => ({
                  key: String(prev.id), label: prev.title, onClick: () => {
                    const task = all.get(prev.id);
                    if (task) edit(task);
                    else navigate(`/tasks?focusTask=${prev.id}`);
                  },
                }))}}><button aria-label={`查看 ${t.title} 的前置任务`}>↗</button></ActionMenu>}
                <button className="tl-link" data-bad={bad} title={bad ? "与前置任务排期冲突" : "前后置关联"} aria-label={"关联 "+t.title} onClick={() => link(t)}><LucideLink />{count || ""}</button>
                <button className="tl-date" onClick={() => schedule([t.id])} title="排期与里程碑">{r ? r.dueDay.slice(5) : "排期"}</button>
              </div>
              <div className="tl-track" data-selected={selected.has(t.id)}
                onPointerDown={e => {
                  if (weekly || e.pointerType === "touch" || save.isPending || e.button !== 0 || drag || (e.target as HTMLElement).closest("button")) return;
                  const mode = ((e.target as HTMLElement).dataset.mode ?? "draw") as Drag["mode"];
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDrag({ task:t, start:col(e), at:col(e), mode });
                }}
                onPointerMove={e => {
                  if (drag?.task.id === t.id && drag.at !== col(e)) setDrag({...drag, at:col(e)});
                }}
                onPointerCancel={() => setDrag(undefined)}
                onPointerUp={() => {
                  if (!drag || drag.task.id !== t.id) return;
                  setDrag(undefined);
                  if (drag.at === drag.start && drag.mode !== "draw") {
                    schedule([t.id]);
                    return;
                  }
                  setDraft({ proposed: [...planned].map(([id, dates]) => ({task: all.get(id)!, dates})), skipped });
                }}>
                {outside && r ? <button className="tl-jump" onClick={() => go(shift(r.startDay,-1))}>{r.startDay} ↗</button> :
                  r && <div className="tl-bar" data-mode="move" data-done={!!t.doneAt} data-bad={bad} data-moving={planned.has(t.id)}
                    title={r.startDay+" → "+r.dueDay} style={{left:x(r.startDay)+2, width:Math.max(3, x(r.dueDay)-x(r.startDay)+DAY/step-4)}}>
                    <i data-mode="left" />{r.startDay !== r.dueDay && (dayDiff(r.startDay,r.dueDay)+1)+"天"}<i data-mode="right" />
                  </div>}
              </div>
            </div>;
          })}
          <svg className="tl-lines" width={width} height={rows.length*ROW} aria-hidden="true">
            {today >= from && today <= until && <path d={`M${x(today)+DAY/step/2} 0 v${rows.length*ROW}`} stroke="var(--yellow-line)" />}
            {rows.map(({task:t},i) => (t.predecessorIds ?? []).map(id => {
              const j = indexes.get(id);
              const a = j == null ? undefined : dates(rows[j]!.task);
              const b = dates(t);
              if (j == null || !a || !b) return null;
              const left = x(a.dueDay)+DAY/step-2, right = x(b.startDay)+2;
              const top = ROW*(j+.5), bottom = ROW*(i+.5);
              const y = top + (i > j ? ROW/2 : -ROW/2);
              return <path key={id+"-"+t.id} fill="none" stroke={conflict(rows[j]!.task, t) ? "var(--orange)" : "var(--text-3)"}
                d={`M${left} ${top} h6 V${y} H${right-7} V${bottom} h7 m-4 -4 l4 4 -4 4`} />;
            }))}
          </svg>
        </div>
      </div>
    </div>
  </section>;
}

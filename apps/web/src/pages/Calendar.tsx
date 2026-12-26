import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Popconfirm } from "antd";
import { CalendarOutlined, DeleteOutlined, LeftOutlined, PlusOutlined, RightOutlined } from "@ant-design/icons";
import { isRealDay, localDay } from "@lifeos/shared";
import dayjs from "dayjs";
import { api } from "../lib/api";
import { calendarDays, calendarQueries, dateKey, weekdays, type CalendarView } from "../lib/calendar";
import type { CalendarEvent, Task, TaskCalendar, TimeSlot } from "../lib/types";
import { Button, Loading, Notice, Segmented } from "../components/ui";
import { PageHead } from "../components/layout/PageHead";
import { CalendarEventModal } from "../components/calendar/CalendarEventModal";
import { CalendarChip } from "../components/calendar/CalendarChip";
import { itemId, type Entry } from "../components/calendar/entries";
import { ScheduleTaskModal } from "../components/calendar/ScheduleTaskModal";
import { WeekGrid } from "../components/calendar/WeekGrid";
import { TaskFormModal } from "../components/project/TaskFormModal";
import { invalidateTaskQueries, useTaskMutations } from "../components/project/useTaskMutations";

type DrawKind = Entry["kind"] | "existing";
type Editor = { day: string; slot?: TimeSlot; kind: DrawKind; editing?: Entry };

export function CalendarPage() {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const today = localDay();
  const view: CalendarView = params.get("view") === "week" ? "week" : "month";
  const week = view === "week";
  const requested = params.get("date") ?? "";
  const focus = isRealDay(requested) ? requested : today;
  const date = dayjs(focus);
  const go = (day: string, mode = view) => setParams({ view: mode, date: day }, { replace: true });
  const shift = (n: number) => go(dateKey(date.add(n, week ? "week" : "month")));
  const [editor, setEditor] = useState<Editor | null>(null);
  const [drag, setDrag] = useState<Entry | null>(null);
  const [dropHint, setDropHint] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [drawKind, setDrawKind] = useState<DrawKind>("task");
  const days = useMemo(() => calendarDays(dayjs(focus), view), [focus, view]);
  const [taskQuery, eventQuery] = calendarQueries(days);
  const calendar = useQuery({ queryKey: taskQuery.key, queryFn: () => api.get<TaskCalendar>(taskQuery.url) });
  const events = useQuery({ queryKey: eventQuery.key, queryFn: () => api.get<CalendarEvent[]>(eventQuery.url) });
  const grid = useMemo(() => {
    const map = new Map<string, Entry[]>(days.map(d => [dateKey(d), []]));
    for (const task of calendar.data?.tasks ?? []) {
      if (task.dueDay) map.get(task.dueDay)?.push({ kind: "task", data: task });
    }
    for (const event of events.data ?? []) {
      for (const [day, items] of map) {
        if (day >= event.startDay && day <= (event.endDay ?? event.startDay)) items.push({ kind: "event", data: event });
      }
    }
    return [...map].map(([day, items]) => ({
      day, items: items.sort((a, b) => (a.data.startMinute ?? -1) - (b.data.startMinute ?? -1)),
    }));
  }, [days, calendar.data, events.data]);

  const close = () => setEditor(null);
  const add = (day: string, kind: DrawKind = "task", slot?: TimeSlot) => setEditor({ day, kind, slot });
  const edit = (item: Entry) => setEditor({ kind: item.kind, editing: item, day: focus });
  const task = editor?.editing?.kind === "task" ? editor.editing.data : null;
  const mut = useTaskMutations();
  const fail = (error: Error) => void message.error(error.message);
  const move = useMutation({
    mutationFn: ({ item, day, slot }: { item: Entry; day: string; slot?: TimeSlot }) =>
      item.kind === "task"
        ? api.patch("/tasks/" + item.data.id, { dueDay: day, ...slot })
        : api.patch("/calendar-events/" + item.data.id, { startDay: day, endDay: null, ...slot }),
    onSuccess: (_, { item }) => {
      if (item.kind === "task") void invalidateTaskQueries(qc);
      else void qc.invalidateQueries({ queryKey: ["calendar-events"] });
      void message.success("已调整时间");
    },
    onError: fail,
  });
  const postpone = useMutation({
    mutationFn: () => api.post<{ moved: number }>("/tasks/postpone-overdue", {}),
    onSuccess: res => {
      void invalidateTaskQueries(qc);
      void message.success(`已把 ${res.moved} 条逾期任务顺延到今天`);
    },
    onError: fail,
  });
  const overdue = calendar.data?.overdueOpen ?? [];
  const first = days[0]!;
  const last = days[days.length - 1]!;
  const range = week
    ? first.format("YYYY / MM / DD") + " – " + last.format(first.year() === last.year() ? "MM / DD" : "YYYY / MM / DD")
    : date.format("YYYY / MM");

  return (
    <div className="calendar-page">
      <PageHead eyebrow="CALENDAR" title="任务日历"
        desc={week ? "在空白处拖选时间段，点击已有安排可编辑" : "点击空白处加待办，拖动任务改期，点击日期查看这一周"}
        actions={<>
          <Button onClick={() => add(focus, "event")} icon={<CalendarOutlined />}>新建日程</Button>
          <Button variant="primary" onClick={() => add(focus)}>新建待办</Button>
        </>}
      />
      {overdue.length > 0 && (
        <div className="cal-overdue">
          <Notice title={`已逾期 ${overdue.length} 条`}
            sub={overdue.slice(0, 3).map(t => `「${t.title}」(${t.dueDay?.slice(5)})`).join("、")}
            right={<Button size="sm" onClick={() => postpone.mutate()} disabled={postpone.isPending}>批量顺延到今天</Button>}
          />
        </div>
      )}
      <div className="filter-bar cal-toolbar">
        <Segmented value={view} onChange={mode => go(focus, mode)}
          options={[{ label: "月视图", value: "month" }, { label: "周视图", value: "week" }]} />
        <Button size="sm" onClick={() => go(today)}>今天</Button>
        <div className="cal-nav">
          <Button variant="icon" onClick={() => shift(-1)} ariaLabel={week ? "上一周" : "上个月"} icon={<LeftOutlined />} />
          <span aria-live="polite">{range}</span>
          <Button variant="icon" onClick={() => shift(1)} ariaLabel={week ? "下一周" : "下个月"} icon={<RightOutlined />} />
        </div>
        {week && <label className="cal-choice">拖选
          <select value={drawKind} onChange={e => setDrawKind(e.target.value as DrawKind)}>
            <option value="task">新建待办</option><option value="event">新建日程</option><option value="existing">安排已有待办</option>
          </select>
        </label>}
        <div className="cal-legend">
          <span>{calendar.data?.tasks.length ?? 0} 待办</span>
          <span>{events.data?.length ?? 0} 日程</span>
        </div>
      </div>
      {calendar.isError || events.isError ? (
        <div role="alert">日历读取失败 <Button onClick={() => { void calendar.refetch(); void events.refetch(); }}>重试</Button></div>
      ) : calendar.isLoading || events.isLoading ? <Loading label="正在加载日历" /> : week ? (
        <WeekGrid key={grid[0]?.day} grid={grid} today={today} focus={focus} kind={drawKind === "event" ? "event" : "task"}
          onAdd={(day, slot) => add(day, drawKind, slot)} onEdit={edit}
          onMove={(item, day, slot) => move.mutate({ item, day, slot })} />
      ) : (
        <section className="panel cal-month" aria-label="月视图">
          {weekdays.map(label => <div key={label} className="cal-weekday">{label}</div>)}
          {grid.map(({ day, items }) => {
            const d = dayjs(day);
            const label = d.format("M月D日");
            const showAll = expanded === day;
            return (
              <div key={day} data-day={day}
                className={`cal-cell${day === today ? " is-today" : ""}${d.month() !== date.month() ? " is-other" : ""}${dropHint === day ? " is-drop" : ""}`}
                onClick={e => { if (!(e.target as Element).closest("button")) add(day); }}
                onDragOver={e => { if (drag) { e.preventDefault(); setDropHint(day); } }}
                onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropHint(null); }}
                onDrop={e => {
                  e.preventDefault();
                  if (drag?.kind === "task" && drag.data.dueDay !== day) move.mutate({ item: drag, day });
                  setDrag(null);
                  setDropHint(null);
                }}>
                <div className="cal-cell-head">
                  <button className="cal-date" onClick={() => go(day, "week")} aria-label={label + " 周视图"}>{d.date()}</button>
                  <button className="cal-add" onClick={() => add(day)} aria-label={label + " 加待办"}><PlusOutlined /></button>
                  <button className="cal-add" onClick={() => add(day, "event")} aria-label={label + " 加日程"}><CalendarOutlined /></button>
                </div>
                {(showAll ? items : items.slice(0, 4)).map(item => (
                  <CalendarChip key={itemId(item)} item={item} onEdit={edit} overdue={day < today}
                    onDrag={current => { setDrag(current); setDropHint(null); }} />
                ))}
                {items.length > 4 && <button className="cal-more" onClick={() => setExpanded(showAll ? null : day)}>
                  {showAll ? "收起" : "+" + (items.length - 4) + " 条"}
                </button>}
              </div>
            );
          })}
        </section>
      )}
      {editor?.kind === "existing" && <ScheduleTaskModal day={editor.day} initialSlot={editor.slot} onClose={close} />}
      <CalendarEventModal open={editor?.kind === "event"}
        editing={editor?.editing?.kind === "event" ? editor.editing.data : null}
        defaultDay={editor?.day} defaultSlot={editor?.slot} onClose={close} onSaved={close} />
      <TaskFormModal open={editor?.kind === "task"} editing={task} defaults={{ dueDay: editor?.day, slot: editor?.slot }}
        onClose={close} onSaved={saved => {
          close();
          if (saved.dueDay && !grid.some(d => d.day === saved.dueDay)) go(saved.dueDay);
        }}
        actions={task && <div className="cal-edit-actions">
          <Button size="sm" disabled={mut.toggle.isPending} onClick={() => mut.toggle.mutate(task.id, { onSuccess: close })}>
            {task.doneAt ? "重新打开" : "标记完成"}
          </Button>
          <Popconfirm title="删除这个待办？" okText="删除" cancelText="取消" onConfirm={() => mut.remove.mutate(task.id, { onSuccess: close })}>
            <Button variant="icon" ariaLabel="删除待办" icon={<DeleteOutlined />} />
          </Popconfirm>
        </div>} />
    </div>
  );
}

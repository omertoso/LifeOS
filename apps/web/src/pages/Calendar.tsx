import { useHolidays, MonthStrip, DayFlag } from "../components/Holidays";
import { useFeedback, WorkspaceDialog } from "@/components/ui/overlays";
import { TextInput } from "@/components/ui/fields";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LucideCalendar, LucideTrash2, LucideChevronLeft, LucidePlus, LucideChevronRight } from "lucide-react";
import { isRealDay, localDay } from "@lifeos/shared";
import dayjs from "dayjs";
import { api } from "../lib/api";
import { calendarDays, calendarQueries, dateKey, weekdays, type CalendarView } from "../lib/calendar";
import type { CalendarEvent, TaskCalendar, TimeSlot } from "../lib/types";
import { Button, Loading, Notice, Segmented } from "../components/ui";
import { PageHead } from "../components/layout/PageHead";
import { CalendarEventModal } from "../components/calendar/CalendarEventModal";
import { CalendarChip } from "../components/calendar/CalendarChip";
import { entrySlot, itemId, type Entry } from "../components/calendar/entries";
import { ScheduleTaskModal } from "../components/calendar/ScheduleTaskModal";
import { WeekGrid } from "../components/calendar/WeekGrid";
import { TaskFormModal } from "../components/project/TaskFormModal";
import { invalidateTaskQueries, useTaskMutations } from "../components/project/useTaskMutations";

type Movement={item:Entry;day:string;slot?:TimeSlot;moveRange?:boolean};
type DrawKind = Entry["kind"] | "existing";
type Editor = { day: string; slot?: TimeSlot; kind: DrawKind; editing?: Entry };

export function CalendarPage() {
  const { message } = useFeedback();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const today = localDay();
  const view: CalendarView = params.get("view") === "week" ? "week" : "month";
  const showTaskRanges = params.get("taskDisplay") === "range";
  const week = view === "week";
  const requested = params.get("date") ?? "";
  const focus = isRealDay(requested) ? requested : today;
  const date = dayjs(focus);
  const go = (day: string, mode = view) => setParams({
    view: mode, date: day, ...(showTaskRanges ? { taskDisplay: "range" } : {}),
  }, { replace: true });
  const shift = (n: number) => go(dateKey(date.add(n, week ? "week" : "month")));
  const [editor, setEditor] = useState<Editor | null>(null);
  const [subscription, setSubscription] = useState(false);
  const subscriptionUrl = new URL("/api/calendar-events/subscription.ics", window.location.origin).href;
  const [origin, setOrigin] = useState("");
  const [drag, setDrag] = useState<Entry | null>(null);
  const [dropHint, setDropHint] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [drawKind, setDrawKind] = useState<DrawKind>("task");
  const days = useMemo(() => calendarDays(dayjs(focus), view), [focus, view]);
  const holidays=useHolidays(days[0]!.format("YYYY-MM-DD"),days[days.length-1]!.format("YYYY-MM-DD"));
  const [taskQuery, eventQuery] = calendarQueries(days, showTaskRanges);
  const calendar = useQuery({ queryKey: taskQuery.key, queryFn: () => api.get<TaskCalendar>(taskQuery.url) });
  const events = useQuery({ queryKey: eventQuery.key, queryFn: () => api.get<CalendarEvent[]>(eventQuery.url) });
  const grid = useMemo(() => {
    const map = new Map<string, Entry[]>(days.map(d => [dateKey(d), []]));
    for (const task of calendar.data?.tasks ?? []) {
      if (!task.dueDay) continue;
      const start = showTaskRanges ? task.startDay ?? task.dueDay : task.dueDay;
      for (const [day, items] of map) {
        if (day >= start && day <= task.dueDay) items.push({ kind: "task", data: task, continuation: day !== task.dueDay });
      }
    }
    for (const event of events.data ?? []) {
      for (const [day, items] of map) {
        if (day >= event.startDay && day <= (event.endDay ?? event.startDay)) items.push({ kind: "event", data: event });
      }
    }
    return [...map].map(([day, items]) => ({
      day, items: items.sort((a, b) => (entrySlot(a)?.startMinute ?? -1) - (entrySlot(b)?.startMinute ?? -1)),
    }));
  }, [days, calendar.data, events.data, showTaskRanges]);

  const close = () => setEditor(null);
  const add = (day: string, kind: DrawKind = "task", slot?: TimeSlot) => setEditor({ day, kind, slot });
  const edit = (item: Entry) => setEditor({ kind: item.kind, editing: item, day: focus });
  const task = editor?.editing?.kind === "task" ? editor.editing.data : null;
  const mut = useTaskMutations();
  const fail = (error: Error) => void message.error(error.message);
  const [rangeMove, reviewRange]=useState<Movement>();
  const [batch,reviewBatch]=useState<TaskCalendar["overdueOpen"]>();
  const move = useMutation({
    mutationFn: ({item,day,slot,moveRange=true}:Movement) =>
      item.kind === "task"
        ? api.patch("/tasks/" + item.data.id, { dueDay: day, moveRange, expectedUpdatedAt:item.data.updatedAt, ...slot })
        : api.patch("/calendar-events/" + item.data.id, { startDay: day, moveRange:true, expectedUpdatedAt:item.data.updatedAt, ...slot }),
    onSuccess: (_, { item }) => {
      if (item.kind === "task") void invalidateTaskQueries(qc);
      else void qc.invalidateQueries({ queryKey: ["calendar-events"] });
      void message.success("已调整时间");
    },
    onError: (e:Error)=>{fail(e);void invalidateTaskQueries(qc);void qc.invalidateQueries({queryKey:["calendar-events"]})},
  });
  function requestMove(item:Entry, day:string, slot?:TimeSlot){
    if(item.kind==="task" && item.data.startDay && item.data.dueDay && item.data.dueDay!==day){
      reviewRange({item,day,slot});
    }else move.mutate({item,day,slot});
  }
  const movingTask=rangeMove?.item.kind==="task"?rangeMove.item.data:null;
  const postpone = useMutation({
    mutationFn: () => api.post<{ moved: number }>("/tasks/postpone-overdue", {
        toDay:calendar.data?.today,
        expected:batch?.map(t=>({id:t.id,version:t.updatedAt}))
    }),
    onSuccess: res => {
      void invalidateTaskQueries(qc);
      void message.success(`已把 ${res.moved} 条逾期任务顺延到今天`);
    },
    onError:(e:Error)=>{fail(e);void calendar.refetch()},
    onSettled:()=>reviewBatch(undefined)
  });
  const overdue = calendar.data?.overdueOpen ?? [];
  const first = days[0]!;
  const last = days[days.length - 1]!;
  const range = week
    ? first.format("YYYY / MM / DD") + " – " + last.format(first.year() === last.year() ? "MM / DD" : "YYYY / MM / DD")
    : date.format("YYYY / MM");

  return (
    <div className="calendar-page">
      <PageHead title="任务日历"
        actions={<>
          <Button onClick={() => setSubscription(true)}>订阅日历</Button>
          <Button onClick={() => add(focus, "event")} icon={<LucideCalendar />}>新建日程</Button>
          <Button variant="primary" onClick={() => add(focus)}>新建项目任务</Button>
        </>}
      />
      {subscription && <WorkspaceDialog open title="订阅 LifeOS 日历" onCancel={() => setSubscription(false)} footer={null}>
        <p>在 Apple 日历中添加日历订阅。任务和日程由 LifeOS 编辑，Apple 日历按其刷新设置更新。</p>
        <TextInput aria-label="日历订阅地址" readOnly value={subscriptionUrl} onFocus={event => event.currentTarget.select()} />
        {navigator.clipboard && <Button size="sm" onClick={() => {
          void navigator.clipboard.writeText(subscriptionUrl).then(
            () => message.success("已复制订阅地址"),
            () => message.error("无法访问剪贴板，可从地址栏手动复制"),
          );
        }}>复制地址</Button>}
      </WorkspaceDialog>}
      {rangeMove && movingTask?.startDay && movingTask.dueDay && <WorkspaceDialog open title="调整任务工期"
        onCancel={()=>reviewRange(undefined)} okText="平移整段"
        onOk={()=>{move.mutate(rangeMove);reviewRange(undefined)}}>
        <div className="desk-stack">
          <b>{movingTask.title}</b>
          <p>原计划　{movingTask.startDay} 至 {movingTask.dueDay}</p>
          <p>平移后　{dateKey(dayjs(movingTask.startDay).add(dayjs(rangeMove.day).diff(dayjs(movingTask.dueDay),"day"),"day"))} 至 {rangeMove.day}</p>
          {rangeMove.day < movingTask.startDay ? <small>新截止日早于开始日。可平移整段或取消。</small> :
          <Button onClick={()=>{move.mutate({...rangeMove,moveRange:false});reviewRange(undefined)}}>只改截止日</Button>}
        </div>
      </WorkspaceDialog>}
      {batch && <WorkspaceDialog open title={"顺延 "+batch.length+" 条逾期任务"} okText="确认顺延" onOk={()=>postpone.mutate()}
        onCancel={()=>reviewBatch(undefined)} confirmLoading={postpone.isPending}>
        <p>截止日移至 {calendar.data?.today}，保留工期和时段。</p>
        <ul className="max-h-64 overflow-auto">{batch.map(t=><li key={t.id} className="break-all">{t.dueDay}　{t.title}</li>)}</ul>
      </WorkspaceDialog>}
      {overdue.length > 0 && (
        <div className="cal-overdue">
          <Notice title={`已逾期 ${overdue.length} 条`}
            sub={overdue.slice(0, 3).map(t => `「${t.title}」(${t.dueDay?.slice(5)})`).join("、")}
            right={<Button size="sm" onClick={() => reviewBatch(overdue)} disabled={postpone.isPending}>批量顺延到今天</Button>}
          />
        </div>
      )}
      <MonthStrip holidays={holidays} focus={focus} today={today}/>
      <div className="filter-bar cal-toolbar">
        <Segmented value={view} onChange={mode => go(focus, mode)}
          options={[{ label: "月视图", value: "month" }, { label: "周视图", value: "week" }]} />
        <Segmented value={showTaskRanges ? "range" : "due"} onChange={mode => setParams({
          view, date: focus, ...(mode === "range" ? { taskDisplay: "range" } : {}),
        }, { replace: true })}
          options={[{ label: "仅截止日", value: "due" }, { label: "执行区间", value: "range" }]} />
        <Button size="sm" onClick={() => go(today)}>今天</Button>
        <div className="cal-nav">
          <Button variant="icon" onClick={() => shift(-1)} ariaLabel={week ? "上一周" : "上个月"} icon={<LucideChevronLeft />} />
          <span aria-live="polite">{range}</span>
          <Button variant="icon" onClick={() => shift(1)} ariaLabel={week ? "下一周" : "下个月"} icon={<LucideChevronRight />} />
        </div>
        {week && <label className="cal-choice">新建
          <select value={drawKind} onChange={e => setDrawKind(e.target.value as DrawKind)}>
            <option value="task">新建项目任务</option><option value="event">新建日程</option><option value="existing">安排已有待办</option>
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
        <WeekGrid holidays={holidays} key={grid[0]?.day} grid={grid} today={today} focus={focus} kind={drawKind === "event" ? "event" : "task"}
          onAdd={(day, slot) => add(day, drawKind, slot)} onEdit={edit}
          onMove={requestMove} />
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
                  if (drag && origin && origin!==day) {
                    const start=drag.kind==="event"?dateKey(dayjs(drag.data.startDay).add(dayjs(day).diff(dayjs(origin),"day"),"day")):day;
                    requestMove(drag,start);
                  }
                  setDrag(null);
                  setDropHint(null);
                }}>
                <div className="cal-cell-head">
                  <button className="cal-date" onClick={() => go(day, "week")} aria-label={label + " 周视图"}>{d.date()}</button>
                  <DayFlag item={holidays.byDay.get(day)}/>
                  <button className="cal-add" onClick={() => add(day)} aria-label={label + " 加待办"}><LucidePlus /></button>
                  <button className="cal-add" onClick={() => add(day, "event")} aria-label={label + " 加日程"}><LucideCalendar /></button>
                </div>
                {holidays.byDay.get(day)?.isOffDay&&<div className="disc-festival">{holidays.byDay.get(day)?.name}</div>}
                {(showAll ? items : items.slice(0, 4)).map(item => (
                  <CalendarChip key={itemId(item)} item={item} onEdit={edit} overdue={item.kind === "task" ? Boolean(item.data.dueDay && item.data.dueDay < today) : day < today}
                    onDrag={current => { setOrigin(day); setDrag(current); setDropHint(null); }} />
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
          <Button size="sm" disabled={mut.toggle.isPending} onClick={() => mut.toggleTask(task, close)}>
            {task.doneAt ? "重新打开" : "标记完成"}
          </Button>
          <Button variant="icon" ariaLabel="删除待办" icon={<LucideTrash2 />}
            onClick={() => mut.reviewRemoval.mutate({id:task.id,onRemoved:close})} />
        </div>} />
    </div>
  );
}

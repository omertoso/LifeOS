import { DayFlag, type Holidays } from "../Holidays";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import dayjs from "dayjs";
import type { TimeSlot } from "../../lib/types";
import { clockTime, timeLabel, timeSlot, weekdays } from "../../lib/calendar";
import { CalendarChip } from "./CalendarChip";
import { entrySlot, isDone, itemId, layoutBlocks, selection, type DayEntries, type Entry } from "./entries";

type Drag = {
  id: number;
  column: HTMLElement;
  day: string;
  anchor: number;
  x: number;
  y: number;
  item?: Entry;
  resize: boolean;
};
type Preview = { day: string; slot: TimeSlot; moving?: Entry };
type Props = {
  holidays: Holidays;
  grid: DayEntries[];
  today: string;
  focus: string;
  kind: Entry["kind"];
  onAdd: (day: string, slot?: TimeSlot) => void;
  onEdit: (item: Entry) => void;
  onMove: (item: Entry, day: string, slot: TimeSlot) => void;
};

const hours = Array.from({ length: 24 }, (_, i) => i);
const position = (slot: TimeSlot) => ({
  top: slot.startMinute / 14.4 + "%",
  height: (slot.endMinute - slot.startMinute) / 14.4 + "%",
});
const minuteAt = (column: HTMLElement, y: number) => {
  const rect = column.getBoundingClientRect();
  return (y - rect.top) / rect.height * 1440;
};

function draft(drag: Drag, x: number, y: number): Preview {
  const { column, day, item, anchor } = drag;
  const cursor = minuteAt(column, y);
  const original = timeSlot(item?.data);
  if (!original) return { day, slot: selection(anchor, cursor) };
  if (drag.resize) {
    const endMinute = Math.min(1440, Math.max(original.startMinute + 15, Math.round(cursor / 15) * 15));
    return { day, slot: { ...original, endMinute }, moving: item };
  }
  const duration = original.endMinute - original.startMinute;
  const startMinute = Math.min(1440 - duration, Math.max(0, original.startMinute + Math.round((cursor - anchor) / 15) * 15));
  const target = document.elementFromPoint(x, y)?.closest<HTMLElement>(".cw-day");
  return { day: target?.dataset.day ?? day, slot: { startMinute, endMinute: startMinute + duration }, moving: item };
}

export function WeekGrid({ holidays, grid, today, focus, kind, onAdd, onEdit, onMove }: Props) {
  const scroll = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [cursor, setCursor] = useState({day: focus, hour: 9});
  const [touchDraw, setTouchDraw] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const days = useMemo(() => grid.map(({ day, items }) => ({
    day, blocks: layoutBlocks(items), allDay: items.filter(item => !entrySlot(item)),
  })), [grid]);

  function hourKey(e: React.KeyboardEvent, dayIndex: number, hour: number) {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.nativeEvent.isComposing) return;
    switch (e.key) {
      case "ArrowUp": hour--; break;
      case "ArrowDown": hour++; break;
      case "ArrowLeft": dayIndex--; break;
      case "ArrowRight": dayIndex++; break;
      case "Home": hour = 0; break;
      case "End": hour = 23; break;
      default: return;
    }
    e.preventDefault();
    const target = days[dayIndex];
    if (!target || hour < 0 || hour > 23) return;
    scroll.current?.querySelectorAll<HTMLElement>(".cw-day")[dayIndex]
      ?.querySelectorAll<HTMLButtonElement>(".cw-hour")[hour]?.focus();
  }

  function cancel() {
    drag.current = null;
    setPreview(null);
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") cancel(); };
    const timer = window.setInterval(() => setNow(new Date()), 60000);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", cancel);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", cancel);
    };
  }, []);

  // 初次定位到所选日期，后续数据刷新保留当前滚动位置。
  useLayoutEffect(() => {
    const viewport = scroll.current;
    const column = viewport?.querySelector<HTMLElement>(".cw-day.is-focus");
    if (!viewport || !column) return;
    const first = column.querySelector<HTMLElement>(".cw-block");
    const minute = first ? Number(first.dataset.start) - 60 : 7 * 60;
    viewport.scrollTop = Math.max(0, minute / 1440 * column.offsetHeight);
    const axis = viewport.querySelector<HTMLElement>(".cw-axis")?.offsetWidth ?? 0;
    viewport.scrollLeft = column.getBoundingClientRect().left - viewport.getBoundingClientRect().left
      + viewport.scrollLeft - (viewport.clientWidth + axis - column.offsetWidth) / 2;
  }, [focus]);

  function start(e: PointerEvent<HTMLElement>, day: string, column: HTMLElement, item?: Entry) {
    if (e.button !== 0 || !e.isPrimary || drag.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const anchor = minuteAt(column, e.clientY);
    drag.current = {
      id: e.pointerId, column, anchor, day, x: e.clientX, y: e.clientY, item,
      resize: (e.target as Element).classList.contains("cw-resize"),
    };
    if (!item && (e.pointerType !== "touch" || touchDraw)) setPreview({ day, slot: selection(anchor, anchor) });
  }

  function move(e: PointerEvent) {
    const active = drag.current;
    if (!active || e.pointerId !== active.id || (e.pointerType === "touch" && !touchDraw)) return;
    if (Math.hypot(active.x - e.clientX, active.y - e.clientY) < 4) return;
    if (active.item && isDone(active.item)) return;
    const viewport = scroll.current;
    if (viewport) {
      const rect = viewport.getBoundingClientRect();
      const top = rect.top + (viewport.firstElementChild?.clientHeight ?? 0);
      if (e.clientY < top + 16) viewport.scrollTop -= 12;
      if (e.clientY > rect.bottom - 16) viewport.scrollTop += 12;
    }
    setPreview(draft(active, e.clientX, e.clientY));
  }

  function finish(e: PointerEvent) {
    const active = drag.current;
    if (!active || e.pointerId !== active.id) return;
    cancel();
    const moved = Math.hypot(active.x - e.clientX, active.y - e.clientY) >= 4;
    if (!moved && active.item) return onEdit(active.item);
    if (moved && e.pointerType === "touch" && !touchDraw) return;
    const { day, slot, moving } = draft(active, e.clientX, moved ? e.clientY : active.y);
    if (!moving) onAdd(day, slot);
    else if (!isDone(moving) && (day !== active.day || moving.data.startMinute !== slot.startMinute || moving.data.endMinute !== slot.endMinute)) {
      onMove(moving, day, slot);
    }
  }

  return (
    <>
      <div className="cw-touch">
        <button type="button" aria-pressed={touchDraw} onClick={() => setTouchDraw(!touchDraw)}>
          {touchDraw ? "结束拖选" : "开启拖选"}
        </button>
        {touchDraw ? "拖选时间，或拖动已有安排" : "左右滑动切换日期，点按空白处新建"}
      </div>
      <div className={`panel cw-scroll${touchDraw ? " is-drawing" : ""}`} ref={scroll} aria-label="周视图">
        <div className="cw-header cw-grid">
          <div className="cw-axis cw-caption"><span>时间</span><span>全天</span></div>
          {days.map(({ day, allDay }, i) => (
            <div className={`cw-head${day === focus ? " is-focus" : ""}`} key={day}>
              <button className="cw-date" onClick={() => onAdd(day)} aria-label={day + " 新建全天安排"}>
                {weekdays[i]} <b aria-current={day === today ? "date" : undefined}>{dayjs(day).date()}</b><DayFlag item={holidays.byDay.get(day)}/><span>＋</span>
              </button>
              <div className="cw-all">
                {allDay.map(item => <CalendarChip key={itemId(item)} item={item} onEdit={onEdit} overdue={day < today} />)}
                {!allDay.length && <button type="button" tabIndex={-1} onClick={() => onAdd(day)} aria-label={day + " 全天"}>＋</button>}
              </div>
            </div>
          ))}
        </div>
        <div className="cw-body cw-grid" onPointerMove={move} onPointerUp={finish}
          onPointerCancel={cancel} onLostPointerCapture={cancel}>
          <div className="cw-axis">{hours.map(h => <span key={h}>{clockTime(h * 60)}</span>)}</div>
          {days.map(({ day, blocks }, dayIndex) => (
            <div key={day} data-day={day} className={`cw-day${day === focus ? " is-focus" : ""}`}
              onPointerDown={e => start(e, day, e.currentTarget)}>
              {hours.map(hour => (
                <button className="cw-hour" type="button" key={hour}
                  tabIndex={cursor.day === day && cursor.hour === hour ? 0 : -1}
                  onFocus={() => setCursor({day, hour})}
                  onKeyDown={e => hourKey(e, dayIndex, hour)}
                  aria-label={day + " " + clockTime(hour * 60) + " 新建"}
                  onClick={e => { if (!e.detail) onAdd(day, { startMinute: hour * 60, endMinute: (hour + 1) * 60 }); }} />
              ))}
              {blocks.map(({ item, lane, lanes, ...slot }) => (
                <button type="button" key={itemId(item)} data-start={slot.startMinute}
                  className={`cw-block is-${item.kind}${isDone(item) ? " is-done" : ""}${preview?.moving === item ? " is-moving" : ""}`}
                  style={{ ...position(slot), left: lane / lanes * 100 + "%", width: 100 / lanes + "%" }}
                  title={[timeLabel(slot), item.data.title, item.data.project?.name].filter(Boolean).join(" · ")}
                  onPointerDown={e => { e.stopPropagation(); start(e, day, e.currentTarget.parentElement!, item); }}
                  onClick={e => { if (!e.detail) onEdit(item); }}>
                  <strong>{item.data.title}</strong>
                  <span>{timeLabel(slot)}</span>
                  {item.data.project && <span>{item.data.project.name}</span>}
                  {!isDone(item) && <i className="cw-resize" aria-hidden="true" />}
                </button>
              ))}
              {day === today && <i className="cw-now" style={{ top: (now.getHours() * 60 + now.getMinutes()) / 14.4 + "%" }} />}
              {preview?.day === day && (
                <div className={`cw-preview is-${preview.moving?.kind ?? kind}`} style={position(preview.slot)}>
                  {timeLabel(preview.slot)}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      <p className="cal-help">方向键选时段 · Enter 新建 · 拖选精确到 15 分钟</p>
    </>
  );
}

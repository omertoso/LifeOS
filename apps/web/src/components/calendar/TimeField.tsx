import { LucideClock } from "lucide-react";
import { clockTime } from "../../lib/calendar";
import type { TimeSlot } from "../../lib/types";

const times = Array.from({ length: 97 }, (_, i) => i * 15);

export function TimeField({ value, onChange }: {
  value?: TimeSlot | null;
  onChange?: (slot: TimeSlot | null) => void;
}) {
  if (!value) return (
    <button className="cal-time-add" type="button" onClick={() => onChange?.({ startMinute: 540, endMinute: 600 })}>
      <LucideClock /> 全天 · 设置时间段
    </button>
  );
  const { startMinute, endMinute } = value;
  // 原生下拉框在不同系统上处理方向键的方式不同，统一按相邻选项微调。
  const step = (e: React.KeyboardEvent<HTMLSelectElement>) => {
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || !["ArrowDown", "ArrowUp"].includes(e.key)) return;
    e.preventDefault();
    const el = e.currentTarget;
    const i = el.selectedIndex + (e.key === "ArrowDown" ? 1 : -1);
    if (!el.options[i]) return;
    el.selectedIndex = i;
    el.dispatchEvent(new Event("change", {bubbles:true}));
  };
  const options = (list: number[], current: number) => {
    if (!list.includes(current)) list = [...list, current].sort((a, b) => a - b);
    return list.map(m => <option key={m} value={m}>{clockTime(m)}</option>);
  };
  return (
    <div className="cal-time-field">
      <select onKeyDown={step} aria-label="开始时间" value={startMinute} onChange={e => {
        const start = Number(e.target.value);
        onChange?.({ startMinute: start, endMinute: Math.min(1440, start + endMinute - startMinute) });
      }}>{options(times.slice(0, -1), startMinute)}</select>
      <span>至</span>
      <select onKeyDown={step} aria-label="结束时间" value={endMinute} onChange={e => onChange?.({ startMinute, endMinute: Number(e.target.value) })}>
        {options(times.filter(m => m > startMinute), endMinute)}
      </select>
      <button type="button" onClick={() => onChange?.(null)}>改全天</button>
    </div>
  );
}

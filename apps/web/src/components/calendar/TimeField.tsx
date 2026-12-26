import { ClockCircleOutlined } from "@ant-design/icons";
import { clockTime } from "../../lib/calendar";
import type { TimeSlot } from "../../lib/types";

const times = Array.from({ length: 97 }, (_, i) => i * 15);

export function TimeField({ value, onChange }: {
  value?: TimeSlot | null;
  onChange?: (slot: TimeSlot | null) => void;
}) {
  if (!value) return (
    <button className="cal-time-add" type="button" onClick={() => onChange?.({ startMinute: 540, endMinute: 600 })}>
      <ClockCircleOutlined /> 全天 · 设置时间段
    </button>
  );
  const { startMinute, endMinute } = value;
  const options = (list: number[], current: number) => {
    if (!list.includes(current)) list = [...list, current].sort((a, b) => a - b);
    return list.map(m => <option key={m} value={m}>{clockTime(m)}</option>);
  };
  return (
    <div className="cal-time-field">
      <select aria-label="开始时间" value={startMinute} onChange={e => {
        const start = Number(e.target.value);
        onChange?.({ startMinute: start, endMinute: Math.min(1440, start + endMinute - startMinute) });
      }}>{options(times.slice(0, -1), startMinute)}</select>
      <span>至</span>
      <select aria-label="结束时间" value={endMinute} onChange={e => onChange?.({ startMinute, endMinute: Number(e.target.value) })}>
        {options(times.filter(m => m > startMinute), endMinute)}
      </select>
      <button type="button" onClick={() => onChange?.(null)}>改全天</button>
    </div>
  );
}

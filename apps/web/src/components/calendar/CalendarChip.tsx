import { clockTime, timeLabel } from "../../lib/calendar";
import { isDone, type Entry } from "./entries";

export function CalendarChip({ item, overdue, onEdit, onDrag }: {
  item: Entry;
  overdue: boolean;
  onEdit: (item: Entry) => void;
  onDrag?: (item: Entry | null) => void;
}) {
  const data = item.data;
  const done = isDone(item);
  return (
    <button type="button"
      className={`cal-chip is-${item.kind}${done ? " is-done" : overdue && item.kind === "task" ? " is-late" : ""}`}
      title={[timeLabel(data), data.title, data.project?.name, item.kind === "event" ? item.data.note : null].filter(Boolean).join(" · ")}
      onClick={() => onEdit(item)}
      draggable={!!onDrag && item.kind === "task" && !done}
      onDragStart={e => {
        e.dataTransfer.setData("text/plain", data.title);
        e.dataTransfer.effectAllowed = "move";
        onDrag?.(item);
      }}
      onDragEnd={() => onDrag?.(null)}
    >
      {data.startMinute != null && <b>{clockTime(data.startMinute)} </b>}
      {item.kind === "task" && item.data.priority === "high" && !done && <i aria-label="高优先级">▴ </i>}
      {data.title}
    </button>
  );
}

import { clockTime, timeLabel } from "../../lib/calendar";
import { isContinuation, isDone, type Entry } from "./entries";

export function CalendarChip({ item, overdue, onEdit, onDrag }: {
  item: Entry;
  overdue: boolean;
  onEdit: (item: Entry) => void;
  onDrag?: (item: Entry | null) => void;
}) {
  const data = item.data;
  const done = isDone(item);
  const continuation = isContinuation(item);
  return (
    <button type="button"
      className={`cal-chip is-${item.kind}${done ? " is-done" : overdue && item.kind === "task" ? " is-late" : ""}`}
      title={[continuation ? "执行中，截止 " + (item.kind === "task" ? item.data.dueDay : "") : timeLabel(data), data.title, data.project?.name, item.kind === "event" ? item.data.note : null].filter(Boolean).join(" · ")}
      onClick={() => onEdit(item)}
      draggable={!!onDrag && !done && !continuation}
      onDragStart={e => {
        e.dataTransfer.setData("text/plain", data.title);
        e.dataTransfer.effectAllowed = "move";
        onDrag?.(item);
      }}
      onDragEnd={() => onDrag?.(null)}
    >
      {continuation && <span aria-label="执行中">↳ </span>}
      {!continuation && data.startMinute != null && <b>{clockTime(data.startMinute)} </b>}
      {item.kind === "task" && item.data.priority === "high" && !done && <i aria-label="高优先级">▴ </i>}
      {data.title}
    </button>
  );
}

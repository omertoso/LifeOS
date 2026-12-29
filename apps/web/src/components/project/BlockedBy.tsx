import { Link } from "react-router-dom";
import type { Task } from "../../lib/types";

export function BlockedBy({ task }: { task: Pick<Task, "blockedBy" | "doneAt"> }) {
  if (task.doneAt || !task.blockedBy?.length) return null;
  return <span className="desk-tools text-sm" role="group" aria-label="等待前置任务">
    <span>等待</span>
    {task.blockedBy.map(blocker => <Link key={blocker.id} to={`/tasks?focusTask=${blocker.id}`}>{blocker.title} ↗</Link>)}
  </span>;
}

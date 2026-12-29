import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  useDroppable,
  useDraggable,
  pointerWithin,
} from "@dnd-kit/core";
import type { ComponentProps, ReactNode } from "react";
import type { Task } from "../../lib/types";
import { BOARD_COLUMNS, type BoardColumn } from "../../lib/task-tree";

export function BoardDrag({
  children,
  task,
  setTask,
  move,
  assign,
}: {
  children: ReactNode;
  task?: Task;
  setTask: (id: number | null) => void;
  move: (task: Task, col: BoardColumn) => void;
  assign: (id: number, cycle: number) => void;
}) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 240, tolerance: 6 } }),
  );
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={({ active }) => setTask(Number(active.id))}
      onDragCancel={() => setTask(null)}
      onDragEnd={({ over }) => {
        setTask(null);
        if (!task || !over) return;
        const dest = BOARD_COLUMNS.find((col) => col.key === over.id);
        if (dest) move(task, dest.key);
        else if (
          !task.doneAt &&
          over.data.current?.cycle != null &&
          over.data.current.cycle !== (task.cycleId ?? 0)
        )
          assign(task.id, over.data.current.cycle);
      }}
    >
      {children}
      <DragOverlay dropAnimation={null}>
        {task && <div className="kb-card border-yellow">{task.title}</div>}
      </DragOverlay>
    </DndContext>
  );
}
export function DropColumn({ column, children }: { column: BoardColumn; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: column });
  return (
    <section ref={setNodeRef} className={`kb-col kb-col--${column} ${isOver ? "is-over" : ""}`}>
      {children}
    </section>
  );
}
export function CycleTarget({
  cycle,
  ...props
}: ComponentProps<"button"> & { cycle: number; "data-zone"?: string }) {
  const { setNodeRef, isOver } = useDroppable({ id: "cycle-" + cycle, data: { cycle } });
  return <button {...props} ref={setNodeRef} data-zone={isOver ? "over" : props["data-zone"]} />;
}
export function BoardCard({ task, children }: { task: Task; children: ReactNode }) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: task.id });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      className={`kb-card ${task.doneAt ? "is-done" : ""} ${isDragging ? "is-drag" : ""}`}
    >
      {children}
    </div>
  );
}

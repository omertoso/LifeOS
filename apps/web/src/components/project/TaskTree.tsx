import { Fragment, useCallback, useMemo, useState } from "react";
import { buildTaskTree, type TaskNode } from "../../lib/task-tree";
import type { Task, TaskStage } from "../../lib/types";
import { AddSubtaskRow, SubTaskBox, TaskItem } from "./TaskItem";

/** 任务树需要的全部操作，由所在页面提供（收集箱 / 项目工作区各接各的 mutation） */
export interface TaskTreeHandlers {
  onToggleDone: (task: Task) => void;
  onStage: (task: Task, stage: TaskStage) => void;
  onEdit: (task: Task) => void;
  onDelete: (task: Task) => void;
  onAddSubtask: (parent: Task, title: string) => void;
  onTaskDrag?: (id: number | null) => void;
  renderActions?: (task: Task, add: () => void) => React.ReactNode;
  onOpenProject?: (task: Task) => void;
  selectedIds?: ReadonlySet<number>;
  onToggleSelection?: (task: Task) => void;
}

/**
 * 任务树：顶层任务 → 子任务，逐层缩进。
 * 展开某个任务后，子任务下面带一条"添加子任务"的输入行，回车连续加。
 */
export function TaskTree({
  nodes,
  handlers,
  cycleNames,
  showProject = false,
  showMilestone = false,
  /** 这些任务的上级不在当前列表里，标出出处 */
  orphanParentTitle,
  emptyText = "这里还没有任务",
  selectedIds,
  onToggleSelection,
  expansion,
}: {
  nodes: TaskNode[];
  handlers: TaskTreeHandlers;
  cycleNames?: ReadonlyMap<number, string>;
  showProject?: boolean;
  showMilestone?: boolean;
  orphanParentTitle?: (task: Task) => string | undefined;
  emptyText?: string;
  selectedIds?: ReadonlySet<number>;
  onToggleSelection?: (task: Task) => void;
  expansion?: [Set<number>, React.Dispatch<React.SetStateAction<Set<number>>>];
}) {
  const internalExpansion = useState<Set<number>>(() => new Set());
  const [expanded, setExpanded] = expansion ?? internalExpansion;
  const [adding, setAdding] = useState<number | null>(null);
  const [draft, setDraft] = useState("");

  const toggleExpand = useCallback((id: number) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setAdding((cur) => (cur === id ? null : cur));
  }, [setExpanded]);

  /** 打开某一行的"添加子任务"输入框（展开它的子任务） */
  const openAdd = useCallback((id: number) => {
    setExpanded((prev) => new Set(prev).add(id));
    setAdding(id);
    setDraft("");
  }, [setExpanded]);

  const closeAdd = useCallback(() => {
    setAdding(null);
    setDraft("");
  }, []);
  const openProject = handlers.onOpenProject;

  const render = (list: TaskNode[], depth: number) =>
    list.map(({ task, children }) => {
      const isOpen = expanded.has(task.id);
      const isAdding = adding === task.id;
      const from = orphanParentTitle?.(task);
      // 子任务的项目 / 里程碑继承自上级，跟着缩进显示就够了；上级不在列表里时才补出来
      const showChips = depth === 0 || Boolean(from);
      return (
        <Fragment key={task.id}>
          <TaskItem
            task={task}
            depth={depth}
            expanded={isOpen}
            adding={isAdding}
            onTaskDrag={handlers.onTaskDrag}
            actions={handlers.renderActions?.(task, () => openAdd(task.id))}
            parentTitle={from}
            cycleName={task.cycleId ? cycleNames?.get(task.cycleId) : undefined}
            onToggleExpand={() => toggleExpand(task.id)}
            onToggleDone={() => handlers.onToggleDone(task)}
            onStage={(stage) => handlers.onStage(task, stage)}
            onEdit={() => handlers.onEdit(task)}
            onDelete={() => handlers.onDelete(task)}
            onAddSubtask={() => (isAdding ? closeAdd() : openAdd(task.id))}
            showProject={showProject && showChips}
            showMilestone={showMilestone && showChips}
            onOpenProject={openProject ? () => openProject(task) : undefined}
            selectable={Boolean(onToggleSelection)}
            selected={selectedIds?.has(task.id) ?? false}
            onSelect={() => onToggleSelection?.(task)}
          />
          {isOpen && (
            <SubTaskBox depth={depth}>
              {render(children, depth + 1)}
              {isAdding ? (
                <AddSubtaskRow
                  depth={depth + 1}
                  value={draft}
                  onChange={setDraft}
                  onClose={closeAdd}
                  onSubmit={() => {
                    const title = draft.trim();
                    if (!title) return;
                    handlers.onAddSubtask(task, title);
                    setDraft("");
                  }}
                />
              ) : (
                <button type="button" className="trow trow-add is-btn" style={{ "--depth": depth + 1 } as React.CSSProperties} onClick={() => openAdd(task.id)}>
                  ＋ 添加子任务
                </button>
              )}
            </SubTaskBox>
          )}
        </Fragment>
      );
    });

  return <>{render(nodes, 0)}</>;
}

/**
 * 列表 → 任务树 + 孤儿标注。
 * 上级任务被筛选条件排除时，子任务会被当作顶层显示，这里把它们标出来。
 */
export function useTree(tasks: Task[]) {
  return useMemo(() => {
    const byId = new Set(tasks.map((t) => t.id));
    return {
      nodes: buildTaskTree(tasks),
      orphanParentTitle: (t: Task) => (t.parentId != null && !byId.has(t.parentId) ? t.parent?.title : undefined),
    };
  }, [tasks]);
}

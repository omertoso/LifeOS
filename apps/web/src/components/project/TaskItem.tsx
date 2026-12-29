import { Checkbox, TextInput } from "@/components/ui/fields";
import { Link } from "react-router-dom";
import { timeLabel } from "../../lib/calendar";
import type { ReactNode } from "react";
import { LucideTrash2, LucidePencil, LucidePlus } from "lucide-react";
import { localDay } from "@lifeos/shared";
import type { Task, TaskStage } from "../../lib/types";
import { Button, Check, Chip, Priority } from "../ui";
import { BlockedBy } from "./BlockedBy";

/**
 * 任务行：任务树 / 收集箱 / 项目工作区共用。
 * 勾选、展开子任务、层级信息（进行中 / 子任务进度 / 里程碑 / 所属项目 / 截止）都在这一行里。
 */
export function TaskItem({
  task,
  depth = 0,
  expanded = false,
  adding = false,
  parentTitle,
  cycleName,
  actions,
  onTaskDrag,
  onToggleExpand,
  onToggleDone,
  onEdit,
  onDelete,
  onStage,
  onAddSubtask,
  showProject = false,
  showMilestone = false,
  onOpenProject,
  selectable = false,
  selected = false,
  onSelect,
}: {
  task: Task;
  /** 0 = 顶层；每深一层缩进一档 */
  depth?: number;
  expanded?: boolean;
  /** 这一行的"添加子任务"输入框正开着 */
  adding?: boolean;
  /** 上级任务不在当前列表里时（比如"已完成"视图），标出它来自哪个任务 */
  parentTitle?: string;
  cycleName?: string;
  actions?: ReactNode;
  onTaskDrag?: (id: number | null) => void;
  onToggleExpand?: () => void;
  onToggleDone?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  /** 切换阶段（仅未完成任务显示） */
  onStage?: (stage: TaskStage) => void;
  onAddSubtask?: () => void;
  showProject?: boolean;
  showMilestone?: boolean;
  onOpenProject?: () => void;
  selectable?: boolean;
  selected?: boolean;
  onSelect?: () => void;
}) {
  const done = Boolean(task.doneAt);
  const hasSubs = (task.subTotal ?? 0) > 0;
  const today = localDay();
  const overdue = !done && !!task.dueDay && task.dueDay < today;

  return (
    <div className={`trow ${done ? "is-done" : ""}`} style={{ "--depth": depth } as React.CSSProperties}>
      <button
        type="button"
        className={`trow-twist ${hasSubs ? "" : "is-leaf"}`}
        aria-label={hasSubs ? `${expanded ? "收起" : "展开"} ${task.subTotal} 个子任务` : "展开（可添加子任务）"}
        aria-expanded={expanded}
        disabled={!onToggleExpand}
        onClick={onToggleExpand}
      >
        {hasSubs ? (
          <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16">
            <path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2" />
          </svg>
        ) : "+"}
      </button>
      {selectable && <Checkbox checked={selected} onChange={onSelect} aria-label={`选择任务：${task.title}`} />}
      {!(actions && selectable) && <Check taskId={task.id} checked={done} onChange={() => onToggleDone?.()} label={task.title} />}
      <div className="trow-main">
        <div className="trow-line">
          {onEdit ? <button type="button" className="row-title" onClick={onEdit}
            draggable={!!onTaskDrag && !done}
            title={onTaskDrag && !done ? "点击编辑，拖到左栏安排迭代" : undefined}
            onDragStart={e => {
              e.dataTransfer.setData("text/lifeos-task", String(task.id));
              e.dataTransfer.effectAllowed = "move";
              onTaskDrag?.(task.id);
            }}
            onDragEnd={() => onTaskDrag?.(null)}>{task.title}</button> :
            <span className="row-title">{task.title}</span>}
          {!done && task.stage === "doing" && <Chip tone="blue">进行中</Chip>}
        </div>
        <div className="trow-meta">
          <Priority level={task.priority} />
          {task.completedWithOpenChildren && <Chip tone="yellow">交付例外</Chip>}
          <BlockedBy task={task} />
          {hasSubs && (
            <span className="trow-subp" title={`子任务 ${task.subDone}/${task.subTotal}`}>
              {task.subDone}/{task.subTotal}
            </span>
          )}
          {cycleName && <Chip tone="yellow">{cycleName}</Chip>}
          {parentTitle && <span title={`来自「${parentTitle}」`}>↰ {parentTitle}</span>}
          {showMilestone && task.milestone && <Chip tone="yellow">{task.milestone.title}</Chip>}
          {showProject && task.project && (
            <button
              type="button"
              className="chip chip--lime trow-proj"
              onClick={(e) => {
                e.stopPropagation();
                onOpenProject?.();
              }}
              title="打开项目"
            >
              {task.project.name} ↗
            </button>
          )}
          {task.tag && <Chip>{task.tag}</Chip>}
          {task.dueDay && (
            <Link to={`/calendar?view=week&date=${task.dueDay}`} className="task-calendar-link" title="在周历中查看" style={overdue ? { color: "var(--orange)" } : undefined}>
              {overdue ? "逾期 " : "截止 "}
              {task.dueDay.slice(5)} {timeLabel(task)}
            </Link>
          )}
        </div>
      </div>
      {actions ?? ((onStage || onEdit || onDelete || onAddSubtask) && (
        <div className="trow-actions">
          {!done && onStage && (
            task.stage === "doing" ? (
              <Button size="sm" onClick={() => onStage("todo")} title="移回待办">
                退回待办
              </Button>
            ) : (
              <Button size="sm" onClick={() => onStage("doing")} title="移入进行中">
                开始
              </Button>
            )
          )}
          {onAddSubtask && (
            <Button
              variant="icon"
              size="sm"
              className={adding ? "is-on" : undefined}
              ariaLabel="添加子任务"
              title="添加子任务"
              icon={<LucidePlus />}
              onClick={onAddSubtask}
            />
          )}
          {onEdit && <Button variant="icon" size="sm" ariaLabel="编辑" title="编辑" icon={<LucidePencil />} onClick={onEdit} />}
          {onDelete && <Button variant="icon" size="sm" className="is-danger"
            ariaLabel="删除" title="删除" icon={<LucideTrash2 />} onClick={onDelete} />}
        </div>
      ))}
    </div>
  );
}

/** 子任务的缩进容器：左侧一道竖线标明归属 */
export function SubTaskBox({ depth, children }: { depth: number; children: ReactNode }) {
  return (
    <div className="trow-subs" style={{ "--depth": depth } as React.CSSProperties}>
      {children}
    </div>
  );
}

/** "添加子任务"的内联输入行 */
export function AddSubtaskRow({
  depth,
  value,
  onChange,
  onSubmit,
  onClose,
}: {
  depth: number;
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  /** Esc 或失焦（内容为空时）收起输入框 */
  onClose: () => void;
}) {
  return (
    <div className="trow trow-add" style={{ "--depth": depth } as React.CSSProperties}>
      <span className="trow-plus">＋</span>
      <TextInput
        className="input input--borderless trow-input"
        placeholder="添加子任务，回车保存（Esc 收起）"
        value={value}
        autoFocus
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => {
          if (!value.trim()) onClose();
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat) return;
          if (e.key === "Enter") onSubmit();
          if (e.key === "Escape") {
            onChange("");
            onClose();
          }
        }}
      />
    </div>
  );
}

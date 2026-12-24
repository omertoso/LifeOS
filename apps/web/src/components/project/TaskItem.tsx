import type { ReactNode } from "react";
import { DeleteOutlined, EditOutlined, PlusOutlined } from "@ant-design/icons";
import { Popconfirm } from "antd";
import { localDay } from "@lifeos/shared";
import type { Task, TaskStage } from "../../lib/types";
import { Button, Check, Chip, Priority } from "../ui";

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
  onToggleExpand,
  onToggleDone,
  onEdit,
  onDelete,
  onSkip,
  onStage,
  onAddSubtask,
  showProject = false,
  showMilestone = false,
  onOpenProject,
}: {
  task: Task;
  /** 0 = 顶层；每深一层缩进一档 */
  depth?: number;
  expanded?: boolean;
  /** 这一行的"添加子任务"输入框正开着 */
  adding?: boolean;
  /** 上级任务不在当前列表里时（比如"已完成"视图），标出它来自哪个任务 */
  parentTitle?: string;
  onToggleExpand?: () => void;
  onToggleDone?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  /** 跳过循环任务本次执行 */
  onSkip?: () => void;
  /** 切换阶段（仅未完成任务显示） */
  onStage?: (stage: TaskStage) => void;
  onAddSubtask?: () => void;
  showProject?: boolean;
  showMilestone?: boolean;
  onOpenProject?: () => void;
}) {
  const done = Boolean(task.doneAt);
  const recurring = Boolean(task.recurrence);
  const hasSubs = (task.subTotal ?? 0) > 0;
  const today = localDay();
  const overdue = !done && !!task.dueDay && task.dueDay < today;

  return (
    <div className={`trow ${done ? "is-done" : ""}`} style={{ paddingLeft: 12 + depth * 20 }}>
      <button
        type="button"
        className={`trow-twist ${hasSubs ? "" : "is-leaf"}`}
        aria-label={hasSubs ? `${expanded ? "收起" : "展开"} ${task.subTotal} 个子任务` : "展开（可添加子任务）"}
        disabled={!onToggleExpand}
        onClick={onToggleExpand}
      >
        {hasSubs ? (expanded ? "▾" : "▸") : "+"}
      </button>
      <Check
        checked={done}
        disabled={done && recurring}
        onChange={() => onToggleDone?.()}
        label={recurring && !done ? `完成本次：${task.title}` : task.title}
      />
      <div className="trow-main">
        <div className="trow-line">
          <span className="row-title">{task.title}</span>
          {!done && task.stage === "doing" && <Chip tone="blue">进行中</Chip>}
        </div>
        <div className="trow-meta">
          <Priority level={task.priority} />
          {recurring && <Chip tone="blue">{task.recurrenceLabel ?? "循环"}</Chip>}
          {hasSubs && (
            <span className="trow-subp" title={`子任务 ${task.subDone}/${task.subTotal}`}>
              {task.subDone}/{task.subTotal}
            </span>
          )}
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
            <span className={overdue ? "is-over" : undefined} style={overdue ? { color: "var(--orange)" } : undefined}>
              {recurring ? (done ? "最后 " : overdue ? "逾期 " : "下次 ") : overdue ? "逾期 " : "截止 "}
              {task.dueDay.slice(5)}
            </span>
          )}
        </div>
      </div>
      {(onStage || onEdit || onDelete || onAddSubtask) && (
        <div className="trow-actions">
          {recurring && !done && onSkip && (
            <Button size="sm" onClick={onSkip} title="跳过本次，不记为完成">
              跳过
            </Button>
          )}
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
              icon={<PlusOutlined />}
              onClick={onAddSubtask}
            />
          )}
          {onEdit && <Button variant="icon" size="sm" ariaLabel="编辑" title="编辑" icon={<EditOutlined />} onClick={onEdit} />}
          {onDelete && (
            <Popconfirm
              title="删除这条任务？"
              description={hasSubs ? "它的子任务会保留，升级为独立任务。" : undefined}
              okText="删除"
              cancelText="取消"
              okButtonProps={{ danger: true }}
              onConfirm={onDelete}
            >
              <Button variant="icon" size="sm" className="is-danger" ariaLabel="删除" title="删除" icon={<DeleteOutlined />} />
            </Popconfirm>
          )}
        </div>
      )}
    </div>
  );
}

/** 子任务的缩进容器：左侧一道竖线标明归属 */
export function SubTaskBox({ depth, children }: { depth: number; children: ReactNode }) {
  return (
    <div className="trow-subs" style={{ marginLeft: 12 + depth * 20 + 6 }}>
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
    <div className="trow trow-add" style={{ paddingLeft: 12 + depth * 20 }}>
      <span className="trow-plus">＋</span>
      <input
        className="input input--borderless trow-input"
        placeholder="添加子任务，回车保存（Esc 收起）"
        value={value}
        autoFocus
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => {
          if (!value.trim()) onClose();
        }}
        onKeyDown={(e) => {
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

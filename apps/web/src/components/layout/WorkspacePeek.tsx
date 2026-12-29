import { TaskFormModal } from "../project/TaskFormModal";
import { useTaskMutations } from "../project/useTaskMutations";
import type { Task } from "../../lib/types";
import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import type { SearchResult, EntityType } from "../../lib/types";
import { EntityLinks } from "../EntityLinks";
import { WorkspaceDialog } from "../ui/overlays";
import { Button, Loading } from "../ui";
const kinds: Record<string, EntityType> = {
  tasks: "task",
  projects: "project",
  goals: "goal",
  notes: "note",
};
export default function Peek({
  close,
  focus,
  pin,
  title,
  last,
}: {
  close: () => void;
  focus: () => void;
  pin: (n: string) => void;
  title: string;
  last: { url: string; title: string } | null;
}) {
  const [creating, create] = useState(false);
  const [q, set] = useState(""),
    [text, search] = useState(""),
    [name, rename] = useState(title);
  useEffect(() => {
    const timer = setTimeout(() => search(q.trim().replace(/^@/, "")), 180);
    return () => clearTimeout(timer);
  }, [q]);
  const result = useQuery({
    queryKey: ["search", "peek", text],
    queryFn: () => api.get<SearchResult>("/search?scope=workbench&q=" + encodeURIComponent(text)),
    enabled: !!text,
  });
  const rows = result.data?.groups.flatMap((g) => g.items).filter((r) => kinds[r.type]) ?? [];
  return (
    <WorkspaceDialog open title="工作现场" placement="right" onCancel={close} footer={null}>
      <div className="studio">
        <input
          autoFocus
          placeholder="@ 搜索任务、项目、目标或笔记"
          value={q}
          onChange={(e) => set(e.target.value)}
        />
        {!q && (
          <>
            {last && (
              <Link onClick={close} to={last.url}>
                继续上次工作 · {last.title} →
              </Link>
            )}
            <label>
              当前页签
              <input maxLength={40} value={name} onChange={(e) => rename(e.target.value)} />
            </label>
            <div>
              <Button onClick={() => pin(name.trim())}>固定当前页</Button>{" "}
              <Button onClick={focus}>切换专注模式</Button>
            </div>
            <Button onClick={() => create(true)}>新建任务</Button>
            {creating && <TaskFormModal open editing={null} onClose={() => create(false)} onSaved={close} />}
            <Link onClick={close} to="/actions">
              行动驾驶舱 →
            </Link>
            <Link onClick={close} to="/settings-history">
              配置与恢复 →
            </Link>
          </>
        )}
        {text &&
          (result.isError ? (
            <Button onClick={() => result.refetch()}>重试搜索</Button>
          ) : result.isLoading ? (
            <Loading />
          ) : !rows.length ? (
            "没有匹配的工作项"
          ) : (
            rows.map((r) => (
              <section className="studio-row" key={r.type + r.id}>
                <div>
                  <small>{r.label}</small>
                  <br />
                  <Link
                    onClick={close}
                    to={
                      r.type === "tasks"
                        ? "/tasks?focusTask=" + r.id
                        : r.type === "goals"
                          ? "/goals?focus=" + r.id
                          : r.route
                    }
                  >
                    {r.title} ↗
                  </Link>
                  <p>{r.subtitle}</p>
                </div>
                {r.type === "tasks" && <TaskPeek id={r.id} refresh={() => void result.refetch()} />}
                <EntityLinks sourceId={r.id} sourceType={kinds[r.type]!} />
              </section>
            ))
          ))}
      </div>
    </WorkspaceDialog>
  );
}

function TaskPeek({ id, refresh }: { id: number; refresh: () => void }) {
  const [open, show] = useState(false),
    [editing, edit] = useState(false);
  const task = useQuery({
    queryKey: ["tasks", "peek", id],
    queryFn: () => api.get<Task>("/tasks/" + id),
    enabled: open,
    staleTime: 0,
  });
  const actions = useTaskMutations();
  const row = task.data;
  return (
    <details onToggle={(e) => show(e.currentTarget.open)} className="w-full">
      <summary>任务操作</summary>
      {open &&
        (task.isError ? (
          <Button onClick={() => task.refetch()}>重试读取</Button>
        ) : row ? (
          <div className="studio">
            <p>
              {row.project?.name ?? "未分配"} · {row.dueDay ?? "未排期"}
            </p>
            <p className="whitespace-pre-wrap">{row.notes}</p>
            <div className="desk-tools">
              <Button onClick={() => edit(true)}>编辑与移动</Button>
              <Button
                disabled={actions.toggle.isPending || task.isFetching}
                onClick={() => actions.toggleTask(row, refresh)}
              >
                {row.doneAt ? "重新打开" : "标记完成"}
              </Button>
            </div>
            {editing && (
              <TaskFormModal
                open
                editing={row}
                onClose={() => edit(false)}
                onSaved={() => {
                  edit(false);
                  refresh();
                  void actions.refresh();
                }}
              />
            )}
          </div>
        ) : (
          <Loading />
        ))}
    </details>
  );
}

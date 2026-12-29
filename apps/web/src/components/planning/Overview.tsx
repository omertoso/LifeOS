import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { localDay } from "@lifeos/shared";
import { toast } from "sonner";
import { api } from "../../lib/api";
import type { Task, Project } from "../../lib/types";
import { duration } from "../../lib/duration";
import { readLocal } from "../workbench/context";
import { estimate } from "./Agenda";
import { Button } from "../ui";
import { WorkspaceDialog } from "../ui/overlays";
import { TextInput } from "../ui/fields";
import { QueryError } from "../ui/query-error";
export function ProjectOverview({
  project,
  tasks,
  nextTaskId,
}: {
  project: Project;
  tasks: Task[];
  nextTaskId: number | null;
}) {
  const [open, show] = useState(false),
    [clone, edit] = useState(false),
    [name, set] = useState((project.name + " · 副本").slice(0, 120));
  const qc = useQueryClient(),
    go = useNavigate();
  const chosen = tasks.find((t) => t.id === nextTaskId);
  const selectNext = useMutation({
    mutationFn: (taskId: number | null) =>
      api.post("/projects/" + project.id + "/next-task", { taskId, expected: nextTaskId }),
    onSettled: async () => {
      await Promise.all(["overview", "project-detail"].map((key) => qc.invalidateQueries({ queryKey: [key] })));
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const duplicate = useMutation({
    mutationFn: () => api.post<Project>("/planning/projects/" + project.id + "/clone", { name }),
    onSuccess: (p) => {
      void qc.invalidateQueries({ queryKey: ["projects"] });
      go("/projects/" + p.id);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const times = useQuery({
    queryKey: ["project-detail", project.id, "time"],
    queryFn: () => api.get<Record<number, number>>("/planning/projects/" + project.id + "/time"),
    enabled: open,
  });
  const incomplete = tasks.filter((t) => !t.doneAt);
  const late = incomplete.filter((t) => t.dueDay && t.dueDay < localDay());
  const ids = new Set(incomplete.map((t) => t.id));
  const blocked = incomplete.filter((t) => t.predecessorIds?.some((id) => ids.has(id)));
  const next = incomplete.find((t) => !blocked.includes(t));
  const values = readLocal<Record<number, number>>("planning.estimates", {});
  const sum = Object.values(times.data ?? {}).reduce((s, n) => s + n, 0);
  const parents = new Set(tasks.map((t) => t.parentId));
  const planned = tasks.filter((t) => !parents.has(t.id)).reduce((s, t) => s + estimate(t, values), 0);
  return (
    <details className="plan-fold" onToggle={(e) => show(e.currentTarget.open)}>
      <summary>
        项目概览　
        <small>
          {nextTaskId && (chosen?.doneAt ? "已完成 · 选择下一步　" : !chosen ? "任务已移出 · 重新选择　" : "")}
          {late.length} 逾期 · {blocked.length} 阻塞
          {project.dueDay && project.dueDay < localDay() && project.status !== "done" ? " · 项目已超期" : ""}
        </small>
      </summary>
      <div className="desk-stack">
        <div className="desk-tools">
          <label>
            下一步　
            <select
              aria-label="项目下一步任务"
              value={nextTaskId ?? ""}
              disabled={selectNext.isPending}
              style={{ maxWidth: "min(65vw,320px)" }}
              onChange={(e) => selectNext.mutate(Number(e.target.value) || null)}
            >
              <option value="">{project.nextAction ? "使用原文字" : "未绑定任务"}</option>
              {nextTaskId && (!chosen || chosen.doneAt) && (
                <option value={nextTaskId} disabled>
                  {chosen ? "已完成" : "已移出"} · 选择下一步
                </option>
              )}
              {incomplete.map((t) => (
                <option key={t.id} value={t.id}>
                  {blocked.includes(t) ? "等待前置 · " : ""}
                  {t.title}
                </option>
              ))}
            </select>
          </label>
          {!nextTaskId && project.nextAction && <span>{project.nextAction}</span>}
          {!nextTaskId && next && <Link to={"/tasks?focusTask=" + next.id}>可执行 · {next.title} →</Link>}
          <Button size="sm" onClick={() => edit(true)}>
            用作模板
          </Button>
          <Link to={"/projects/" + project.id + "/wiki"}>资料与复盘 →</Link>
        </div>
        {times.isError ? (
          <QueryError retry={times.refetch} />
        ) : (
          times.data && (
            <b>
              预计 {planned} 分钟 · 实际专注 {duration(sum)}
            </b>
          )
        )}
        <small>预计仅计末级任务，默认按已排时段或 30 分钟。实际仅计已保存的专注。</small>
        <div className="plan-scroll">
          {tasks.map((t) => (
            <div className="plan-line" key={t.id}>
              <Link to={"/tasks?focusTask=" + t.id}>{t.title}</Link>
              <small>
                {[
                  late.includes(t) ? "逾期" : "",
                  blocked.includes(t) ? "阻塞" : "",
                  t.doneAt ? "完成" : "",
                  parents.has(t.id) ? "" : estimate(t, values) + " 分钟",
                  duration(times.data?.[t.id] ?? 0),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </div>
          ))}
        </div>
      </div>
      <WorkspaceDialog
        open={clone}
        title="从项目创建"
        onCancel={() => edit(false)}
        onOk={() => duplicate.mutate()}
        confirmLoading={duplicate.isPending}
        okButtonProps={{ disabled: !name.trim() }}
        okText="创建项目"
      >
        <TextInput aria-label="副本名称" value={name} maxLength={120} onChange={(e) => set(e.target.value)} />
        <p>复制说明、里程碑、任务树与依赖，重新安排日期和迭代。保留原项目。</p>
      </WorkspaceDialog>
    </details>
  );
}

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Select } from "antd";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import type { Project, Task } from "../lib/types";
import { Button, EmptyState, Panel, Segmented, SkeletonRows } from "../components/ui";
import { useStagger } from "../components/motion/Reveal";
import { useDateSort } from "../components/DateSort";
import { PageHead } from "../components/layout/PageHead";
import { ProjectField, TaskFormModal, type TaskFormDefaults } from "../components/project/TaskFormModal";
import { TaskTree, useTree, type TaskTreeHandlers } from "../components/project/TaskTree";
import { invalidateTaskQueries, useTaskMutations } from "../components/project/useTaskMutations";
import { TaskRecurrenceManager } from "../components/tasks/TaskRecurrenceManager";

type View = "open" | "done" | "all";

/**
 * 任务页：所有任务的集中入口。
 * 快速收集时就能选项目；完整表单里可以就地新建项目 / 里程碑、挂到上级任务下；
 * 列表按 项目 → 上级任务 → 子任务 的层级展示，项目名可点进项目工作区。
 */
export function TasksPage() {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const sort = useDateSort("Tasks");
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [view, setView] = useState<View>(() => searchParams.has("focusTask") ? "all" : "open");
  const [tagFilter, setTagFilter] = useState<string | undefined>();
  const [projectFilter, setProjectFilter] = useState<string | undefined>();
  const [quickTitle, setQuickTitle] = useState("");
  const [quickProject, setQuickProject] = useState<number | null>(null);
  const [modal, setModal] = useState<{ open: boolean; editing: Task | null; defaults?: TaskFormDefaults }>({
    open: false,
    editing: null,
  });

  const tasks = useQuery({
    queryKey: ["tasks", view, tagFilter, projectFilter, sort.order],
    queryFn: () =>
      api.get<Task[]>(
        `/tasks?view=${view}&order=${sort.order}${tagFilter ? `&tag=${encodeURIComponent(tagFilter)}` : ""}${
          projectFilter ? `&projectId=${encodeURIComponent(projectFilter)}` : ""
        }`,
      ),
  });
  const tags = useQuery({ queryKey: ["task-tags"], queryFn: () => api.get<string[]>("/tasks/tags") });
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<Project[]>("/projects") });
  const rows = tasks.data ?? [];
  const { nodes, orphanParentTitle } = useTree(rows);
  const list = useStagger<HTMLDivElement>();

  const mut = useTaskMutations();

  /** 筛选项目时，快速收集默认归到同一个项目（也可以单独改） */
  const filterProjectId = projectFilter && projectFilter !== "none" ? Number(projectFilter) : null;
  useEffect(() => {
    setQuickProject(filterProjectId);
  }, [filterProjectId]);
  useEffect(() => {
    const draft = searchParams.get("draft");
    if (!draft) return;
    setModal({ open: true, editing: null, defaults: { title: draft, projectId: filterProjectId } });
    const next = new URLSearchParams(searchParams);
    next.delete("draft");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, filterProjectId]);

  useEffect(() => {
    const focusTask = searchParams.get("focusTask");
    if (!focusTask || !tasks.isSuccess) return;
    const task = rows.find((item) => item.id === Number(focusTask));
    if (task) setModal({ open: true, editing: task });
    else void message.error("找不到这条任务，可能已被删除");
    const next = new URLSearchParams(searchParams);
    next.delete("focusTask");
    setSearchParams(next, { replace: true });
  }, [tasks.isSuccess, tasks.data, searchParams, setSearchParams]);

  const createTask = useMutation({
    mutationFn: (body: { title: string; projectId?: number | null }) => api.post<Task>("/tasks", body),
    onSuccess: (task) => {
      invalidateTaskQueries(qc);
      setQuickTitle("");
      void message.success(task.projectId ? "已创建并归入项目" : "已加入收集箱");
    },
    onError: (e: Error) => void message.error(e.message),
  });

  const handlers: TaskTreeHandlers = {
    onToggleDone: (t) => mut.toggle.mutate(t.id),
    onStage: (t, stage) => mut.setStage.mutate({ id: t.id, stage }),
    onEdit: (t) => setModal({ open: true, editing: t }),
    onDelete: (t) => mut.remove.mutate(t.id),
    onAddSubtask: (parent, title) => mut.addSubtask.mutate({ parentId: parent.id, title }),
    onOpenProject: (t) => t.projectId && navigate(`/projects/${t.projectId}`),
  };

  const submitQuick = () => {
    const title = quickTitle.trim();
    if (title) createTask.mutate({ title, projectId: quickProject });
  };
  const closeModal = () => setModal({ open: false, editing: null });

  return (
    <div>
      <PageHead
        eyebrow="INBOX"
        title="任务"
        desc="收集 → 归入项目 → 拆成子任务 → 推进"
        actions={
          <Button variant="primary" onClick={() => setModal({ open: true, editing: null, defaults: { projectId: filterProjectId } })}>
            新建任务
          </Button>
        }
      />

      {/* 快速收集：一句话 + 归属项目，回车即存 */}
      <div className="panel" style={{ marginTop: 14 }}>
        <div className="quick">
          <span className="mono">&gt;_</span>
          <input
            className="input input--borderless quick-input"
            placeholder="想到什么就输进来，回车保存…"
            value={quickTitle}
            maxLength={200}
            onChange={(e) => setQuickTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitQuick();
            }}
          />
          <span className="quick-proj">
            <ProjectField value={quickProject} onChange={setQuickProject} />
          </span>
          <Button variant="ghost" disabled={!quickTitle.trim()} onClick={submitQuick}>
            收下
          </Button>
        </div>
      </div>

      <div className="filter-bar task-filters">
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { label: "未完成", value: "open" },
            { label: "已完成", value: "done" },
            { label: "全部", value: "all" },
          ]}
        />
        <Select
          allowClear
          placeholder="按标签筛选"
          style={{ minWidth: 130 }}
          value={tagFilter}
          onChange={setTagFilter}
          options={(tags.data ?? []).map((t) => ({ label: t, value: t }))}
        />
        <Select
          allowClear
          placeholder="按项目筛选"
          style={{ minWidth: 150 }}
          value={projectFilter}
          onChange={setProjectFilter}
          options={[{ label: "未挂项目", value: "none" }, ...(projects.data ?? []).map((p) => ({ label: p.name, value: String(p.id) }))]}
        />
        {sort.control}
        <span className="mono" style={{ marginLeft: "auto", fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
          {tasks.isLoading ? "…" : `${rows.length} 条`}
        </span>
      </div>

      <Panel no="01" title="任务列表" count={tasks.isLoading ? undefined : `${rows.length} 条`} className="mt-3">
        {tasks.isLoading ? (
          <SkeletonRows count={6} />
        ) : rows.length === 0 ? (
          <EmptyState code="EMPTY">
            {view === "open" ? "没有未完成的任务 —— 清空收集箱的感觉不错" : "这里还没有任务"}
          </EmptyState>
        ) : (
          <div ref={list.ref} className={list.className}>
            <TaskTree
              nodes={nodes}
              handlers={handlers}
              showProject
              showMilestone
              orphanParentTitle={orphanParentTitle}
            />
          </div>
        )}
      </Panel>

      <TaskRecurrenceManager />

      <TaskFormModal
        open={modal.open}
        editing={modal.editing}
        defaults={modal.defaults}
        parentCandidates={rows}
        onClose={closeModal}
        onSaved={closeModal}
      />
    </div>
  );
}

import { TextInput } from "@/components/ui/fields";
import { QueryError } from "../components/ui/query-error";
import { useFeedback } from "@/components/ui/overlays";
import { Combobox } from "@/components/ui/combobox";
import { localDay } from "@lifeos/shared";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import type { Project, Task } from "../lib/types";
import { Button, EmptyState, Panel, Segmented, SkeletonRows } from "../components/ui";
import { useStagger } from "../components/motion/Reveal";
import { useDateSort } from "../components/DateSort";
import { PageHead } from "../components/layout/PageHead";
import { ProjectField, TaskFormModal, type TaskFormDefaults } from "../components/project/TaskFormModal";
import { TaskTree, useTree, type TaskTreeHandlers } from "../components/project/TaskTree";
import { invalidateTaskQueries, useTaskMutations } from "../components/project/useTaskMutations";
import { TaskRecurrenceManager } from "../components/tasks/TaskRecurrenceManager";

type View = "today" | "open" | "done" | "all";

/**
 * 任务页：所有任务的集中入口。
 * 快速收集时就能选项目；完整表单里可以就地新建项目 / 里程碑、挂到上级任务下；
 * 列表按 项目 → 上级任务 → 子任务 的层级展示，项目名可点进项目工作区。
 */
export function TasksPage() {
  const { message } = useFeedback();
  const qc = useQueryClient();
  const sort = useDateSort("Tasks");
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [view, setView] = useState<View>(() => searchParams.has("focusTask") ? "all" : searchParams.get("view") === "today" ? "today" : "open");
  const [tagFilter, setTagFilter] = useState<string | undefined>();
  const [projectFilter, setProjectFilter] = useState<string | undefined>();
  const filterKey = JSON.stringify([view, tagFilter, projectFilter, sort.order]);
  const [pagination, setPagination] = useState({ key: "", page: 1 });
  const page = pagination.key === filterKey ? pagination.page : 1;
  const [quickTitle, setQuickTitle] = useState("");
  const [quickProject, setQuickProject] = useState<number | null>(null);
  const [modal, setModal] = useState<{ open: boolean; editing: Task | null; defaults?: TaskFormDefaults }>({
    open: false,
    editing: null,
  });

  const tasks = useQuery({
    queryKey: ["tasks", view, tagFilter, projectFilter, sort.order, page],
    queryFn: () =>
      api.get<{ items: Task[]; total: number; page: number; pageSize: number }>(
        `/tasks?page=${page}&view=${view}&order=${sort.order}${tagFilter ? `&tag=${encodeURIComponent(tagFilter)}` : ""}${
          projectFilter ? `&projectId=${encodeURIComponent(projectFilter)}` : ""
        }`,
      ),
  });
  const tags = useQuery({ queryKey: ["task-tags"], queryFn: () => api.get<string[]>("/tasks/tags") });
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<Project[]>("/projects") });
  const rows = tasks.data?.items ?? [];
  const total = tasks.data?.total ?? 0;
  const currentPage = tasks.data?.page ?? page;
  const lastPage = Math.max(1, Math.ceil(total / (tasks.data?.pageSize ?? 100)));
  const focusId = searchParams.get("focusTask");
  const focusTask = useQuery({
    queryKey: ["tasks", "detail", focusId],
    queryFn: () => api.get<Task>("/tasks/" + encodeURIComponent(focusId!)),
    enabled: focusId !== null,
    staleTime: 0,
    retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 1,
  });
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
    if (!focusId || !focusTask.data || focusTask.isFetching) return;
    setModal({ open: true, editing: focusTask.data });
    const next = new URLSearchParams(searchParams);
    next.delete("focusTask");
    setSearchParams(next, { replace: true });
  }, [focusId, focusTask.data, focusTask.isFetching, searchParams, setSearchParams]);

  const createTask = useMutation({
    mutationFn: (body: { title: string; projectId?: number | null }) => api.post<Task>("/tasks", view === "today" ? {...body,dueDay:localDay()} : body),
    onSuccess: (task) => {
      invalidateTaskQueries(qc);
      setQuickTitle("");
      void message.success(view === "today" ? "已加入今日" : task.projectId ? "已创建并归入项目" : "已加入收集箱");
    },
    onError: (e: Error) => void message.error(e.message),
  });

  const handlers: TaskTreeHandlers = {
    onToggleDone: (t) => mut.toggleTask(t),
    onStage: (t, stage) => mut.setStage.mutate({ task: t, stage }),
    onEdit: (t) => setModal({ open: true, editing: t }),
    onDelete: (t) => mut.reviewRemoval.mutate({id:t.id}),
    onAddSubtask: (parent, title) => mut.addSubtask.mutate({ parentId: parent.id, title }),
    onOpenProject: (t) => t.projectId && navigate(`/projects/${t.projectId}`),
  };

  const submitQuick = () => {
    const title = quickTitle.trim();
    if (title && !createTask.isPending) createTask.mutate({ title, projectId: quickProject });
  };
  const closeModal = () => setModal({ open: false, editing: null });

  return (
    <div>
      <PageHead
        title="任务"
        actions={
          <Button variant="primary" onClick={() => setModal({ open: true, editing: null, defaults: { projectId: filterProjectId, dueDay:view === "today" ? localDay() : undefined } })}>
            新建任务
          </Button>
        }
      />
      {focusId !== null && focusTask.isError && <QueryError retry={focusTask.refetch} message={focusTask.error.message} />}

      {/* 快速收集：一句话 + 归属项目，回车即存 */}
      <div className="panel" style={{ marginTop: 14 }}>
        <div className="quick">
          <span className="mono">&gt;_</span>
          <TextInput
            className="input input--borderless quick-input"
            placeholder="想到什么就输进来，回车保存…"
            value={quickTitle}
            maxLength={200}
            onChange={(e) => setQuickTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.repeat && !e.nativeEvent.isComposing && e.keyCode !== 229) submitQuick();
            }}
          />
          <span className="quick-proj">
            <ProjectField value={quickProject} onChange={setQuickProject} />
          </span>
          <Button variant="ghost" disabled={!quickTitle.trim() || createTask.isPending} onClick={submitQuick}>
            收下
          </Button>
        </div>
      </div>

      <div className="filter-bar task-filters">
        <Segmented
          value={view}
          onChange={v => {
            setView(v);
            setSearchParams(v === "today" ? {view:"today"} : {},{replace:true});
          }}
          options={[
            { label: "今日", value: "today" },
            { label: "未完成", value: "open" },
            { label: "已完成", value: "done" },
            { label: "全部", value: "all" },
          ]}
        />
        <Combobox
          allowClear
          placeholder="按标签筛选"
          style={{ minWidth: 130 }}
          value={tagFilter}
          onChange={setTagFilter}
          options={(tags.data ?? []).map((t) => ({ label: t, value: t }))}
        />
        <Combobox
          allowClear
          placeholder="按项目筛选"
          style={{ minWidth: 150 }}
          value={projectFilter}
          onChange={setProjectFilter}
          options={[{ label: "未挂项目", value: "none" }, ...(projects.data ?? []).map((p) => ({ label: p.name, value: String(p.id) }))]}
        />
        {sort.control}
        <span className="mono" style={{ marginLeft: "auto", fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
          {tasks.isLoading ? "…" : `${total} 条`}
        </span>
      </div>

      <Panel no="01" title="任务列表" count={tasks.isLoading ? undefined : `${total} 条`} className="mt-3">
        {tasks.isError && !tasks.data ? <QueryError retry={() => tasks.refetch()} /> : tasks.isLoading ? (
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
        {tasks.data && lastPage > 1 && (
          <nav aria-label="任务分页" className="desk-tools px-3 py-2">
            <Button size="sm" disabled={currentPage === 1} onClick={() => setPagination({key:filterKey,page:currentPage-1})}>上一页</Button>
            <span role="status">第 {currentPage} / {lastPage} 页</span>
            <Button size="sm" disabled={currentPage === lastPage} onClick={() => setPagination({key:filterKey,page:currentPage+1})}>下一页</Button>
          </nav>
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

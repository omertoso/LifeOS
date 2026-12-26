import { timeLabel } from "../lib/calendar";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Input, Popconfirm, Select } from "antd";
import { DeleteOutlined, EditOutlined, LeftOutlined, PlusOutlined, RightOutlined } from "@ant-design/icons";
import { Link, useNavigate, useParams } from "react-router-dom";
import { localDay } from "@lifeos/shared";
import { api } from "../lib/api";
import { money } from "../lib/format";
import { BOARD_COLUMNS, buildTaskTree, columnOf, sortTasks, type BoardColumn } from "../lib/task-tree";
import type { LedgerEntry, Milestone, ProjectDetail as ProjectDetailData, ProjectStatus, Task } from "../lib/types";
import { Bar, Button, Check, Chip, EmptyState, PageSkeleton, Panel, Priority, Row, Segmented } from "../components/ui";
import { byDate, useDateSort, type DateOrder } from "../components/DateSort";
import { PageHead } from "../components/layout/PageHead";
import { EntityLinks } from "../components/EntityLinks";
import { TaskFormModal, type TaskFormDefaults } from "../components/project/TaskFormModal";
import { TaskTree, type TaskTreeHandlers } from "../components/project/TaskTree";
import { MilestoneFormModal, ProjectFormModal, STATUS_OPTIONS } from "../components/project/ProjectFormModal";
import { usePersistedState, useTaskMutations } from "../components/project/useTaskMutations";

const DRAG_MIME = "text/lifeos-task";

interface SavedProjectView {
  id: string;
  name: string;
  layout: "list" | "board";
  order?: DateOrder;
  search: string;
  stage?: string;
  priority?: string;
  milestoneId?: number;
}

/**
 * 项目工作区（/projects/:id）：项目 → 里程碑 → 任务 → 子任务。
 * 列表视图按里程碑分组展开任务树；看板视图按 待办 / 进行中 / 已完成 三列拖拽推进。
 */
export function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const projectId = Number(id);
  const valid = Number.isInteger(projectId) && projectId > 0;
  const navigate = useNavigate();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const sort = useDateSort("ProjectDetail");

  const detail = useQuery({
    queryKey: ["project-detail", projectId],
    queryFn: () => api.get<ProjectDetailData>(`/projects/${projectId}`),
    enabled: valid,
    retry: false,
  });

  const [taskModal, setTaskModal] = useState<{ open: boolean; editing: Task | null; defaults?: TaskFormDefaults }>({
    open: false,
    editing: null,
  });
  const [msModal, setMsModal] = useState<{ open: boolean; editing: Milestone | null }>({ open: false, editing: null });
  const [projModalOpen, setProjModalOpen] = useState(false);
  const [view, setView] = usePersistedState<"list" | "board">("lifeos.project.view", "list");
  const [taskSearch, setTaskSearch] = useState("");
  const [taskStageFilter, setTaskStageFilter] = useState<string>();
  const [taskPriorityFilter, setTaskPriorityFilter] = useState<string>();
  const [taskMilestoneFilter, setTaskMilestoneFilter] = useState<number>();
  const [savedViews, setSavedViews] = usePersistedState<SavedProjectView[]>(`lifeos.project.savedViews.${projectId}`, []);
  const [savedViewName, setSavedViewName] = useState("");
  const [selectedSavedView, setSelectedSavedView] = useState<string>();
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<number>>(() => new Set());
  const [dragId, setDragId] = useState<number | null>(null);
  const [overCol, setOverCol] = useState<BoardColumn | null>(null);

  const data = detail.data;
  const project = data?.project;
  const tasks = useMemo(() => (data ? byDate(sortTasks(data.tasks), sort.order) : []), [data, sort.order]);
  const milestones = byDate(data?.milestones ?? [], sort.order);
  const entries = data?.entries ?? [];
  const visibleTasks = useMemo(() => {
    const query = taskSearch.trim().toLocaleLowerCase();
    return tasks.filter((task) => {
      if (query && !`${task.title} ${task.notes ?? ""} ${task.tag ?? ""}`.toLocaleLowerCase().includes(query)) return false;
      if (taskStageFilter === "done" && !task.doneAt) return false;
      if (taskStageFilter === "todo" && (task.doneAt || task.stage === "doing")) return false;
      if (taskStageFilter === "doing" && (task.doneAt || task.stage !== "doing")) return false;
      if (taskPriorityFilter && task.priority !== taskPriorityFilter) return false;
      if (taskMilestoneFilter != null && task.milestoneId !== taskMilestoneFilter) return false;
      return true;
    });
  }, [tasks, taskSearch, taskStageFilter, taskPriorityFilter, taskMilestoneFilter]);

  const mut = useTaskMutations();
  const invalidateAll = () => {
    mut.refresh();
    for (const key of ["milestones", "project-detail", "projects"]) void qc.invalidateQueries({ queryKey: [key] });
  };
  const fail = (e: Error) => void message.error(e.message);

  useEffect(() => {
    setSelectedTaskIds(new Set());
  }, [projectId, taskSearch, taskStageFilter, taskPriorityFilter, taskMilestoneFilter, view]);

  useEffect(() => {
    setSelectedSavedView(undefined);
  }, [projectId]);

  const bulkUpdate = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post<{ updated: number }>("/tasks/bulk-update", body),
    onSuccess: (result) => {
      setSelectedTaskIds(new Set());
      invalidateAll();
      void message.success(`已批量更新 ${result.updated} 项`);
    },
    onError: fail,
  });

  const saveCurrentView = () => {
    const name = savedViewName.trim();
    if (!name) return;
    const existing = savedViews.find((item) => item.name === name);
    const saved: SavedProjectView = {
      id: existing?.id ?? String(Date.now()),
      name,
      layout: view,
      order: sort.order,
      search: taskSearch,
      stage: taskStageFilter,
      priority: taskPriorityFilter,
      milestoneId: taskMilestoneFilter,
    };
    setSavedViews(existing ? savedViews.map((item) => item.id === existing.id ? saved : item) : [...savedViews, saved]);
    setSelectedSavedView(saved.id);
    setSavedViewName("");
    void message.success(`已保存视图「${name}」`);
  };

  const applySavedView = (id?: string) => {
    setSelectedSavedView(id);
    const saved = savedViews.find((item) => item.id === id);
    if (!saved) return;
    setView(saved.layout);
    sort.setOrder(saved.order ?? "default");
    setTaskSearch(saved.search);
    setTaskStageFilter(saved.stage);
    setTaskPriorityFilter(saved.priority);
    setTaskMilestoneFilter(saved.milestoneId);
  };

  const toggleTaskSelection = (task: Task) => {
    setSelectedTaskIds((previous) => {
      const next = new Set(previous);
      if (next.has(task.id)) next.delete(task.id);
      else next.add(task.id);
      return next;
    });
  };

  const bulk = (patch: Record<string, unknown>) => bulkUpdate.mutate({ ids: [...selectedTaskIds], ...patch });

  const handlers: TaskTreeHandlers = {
    onToggleDone: (t) => mut.toggle.mutate(t.id),
    onStage: (t, stage) => mut.setStage.mutate({ id: t.id, stage }),
    onEdit: (t) => setTaskModal({ open: true, editing: t }),
    onDelete: (t) => mut.remove.mutate(t.id),
    onAddSubtask: (parent, title) => mut.addSubtask.mutate({ parentId: parent.id, title }),
  };

  const toggleMilestone = useMutation({
    mutationFn: (m: Milestone) => api.post(`/milestones/${m.id}/toggle`),
    onSuccess: invalidateAll,
    onError: fail,
  });
  const removeMilestone = useMutation({
    mutationFn: (m: Milestone) => api.del(`/milestones/${m.id}`),
    onSuccess: () => {
      invalidateAll();
      void message.success("里程碑已删除，其下任务保留");
    },
    onError: fail,
  });
  const setStatus = useMutation({
    mutationFn: (status: ProjectStatus) => api.patch<ProjectDetailData["project"]>(`/projects/${projectId}`, { status }),
    onSuccess: invalidateAll,
    onError: fail,
  });

  /* ───────── 看板 ───────── */
  const top = useMemo(() => buildTaskTree(visibleTasks).map(node => node.task), [visibleTasks]);
  const childrenOf = useMemo(() => {
    const map = new Map<number, Task[]>();
    for (const t of tasks) {
      if (t.parentId == null) continue;
      map.set(t.parentId, [...(map.get(t.parentId) ?? []), t]);
    }
    return map;
  }, [tasks]);

  /** 把任务挪到另一列：先改本地缓存给出即时反馈，请求失败再整体回滚 */
  const moveTask = async (task: Task, to: BoardColumn) => {
    const from = columnOf(task);
    if (from === to) return;
    const key = ["project-detail", projectId];
    const prev = qc.getQueryData<ProjectDetailData>(key);
    const paint = (t: Task): Task =>
      to === "done" ? { ...t, doneAt: new Date().toISOString() } : { ...t, doneAt: null, stage: to };
    qc.setQueryData<ProjectDetailData>(key, (d) => (d ? { ...d, tasks: d.tasks.map((t) => (t.id === task.id ? paint(t) : t)) } : d));
    try {
      const wasDone = Boolean(task.doneAt);
      if (wasDone !== (to === "done")) await api.post(`/tasks/${task.id}/toggle`);
      // 从"已完成"拖回来时顺便改成目标列的阶段；未完成的只在阶段变化时才发
      if (to !== "done" && (wasDone || task.stage !== to)) await api.patch(`/tasks/${task.id}`, { stage: to });
      invalidateAll();
    } catch (e) {
      qc.setQueryData(key, prev);
      fail(e as Error);
    }
  };

  /** 相邻列的键（越界时夹回两端，按钮本身已禁用） */
  const neighborCol = (idx: number, delta: number): BoardColumn =>
    BOARD_COLUMNS[Math.min(BOARD_COLUMNS.length - 1, Math.max(0, idx + delta))]?.key ?? "todo";

  const closeTaskModal = () => setTaskModal({ open: false, editing: null });
  const closeMsModal = () => setMsModal({ open: false, editing: null });

  /* ───────── 列表视图：按里程碑分组 ───────── */
  const today = localDay();
  const groups = milestones.map((m) => ({ milestone: m, tasks: visibleTasks.filter((t) => t.milestoneId === m.id) }));
  const loose = visibleTasks.filter((t) => t.milestoneId == null);
  const empty = groups.length === 0 && tasks.length === 0;

  // 以下早退都放在全部 hook 之后
  if (!valid || (detail.isError && !data)) {
    return (
      <div className="panel" style={{ marginTop: 14 }}>
        <EmptyState code="NOT FOUND">项目不存在，可能已被删除</EmptyState>
        <div style={{ display: "flex", justifyContent: "center", paddingBottom: 18 }}>
          <Button onClick={() => navigate("/projects")}>返回项目档案</Button>
        </div>
      </div>
    );
  }
  if (!data || !project) return <PageSkeleton shape="rows" />;

  const addTask = (defaults?: TaskFormDefaults) => setTaskModal({ open: true, editing: null, defaults });

  return (
    <div>
      <button type="button" className="proj-back" onClick={() => navigate("/projects")}>
        <LeftOutlined /> 项目档案
      </button>

      <PageHead
        eyebrow={`PROJECT · ${project.taskTotal} TASK${project.taskTotal === 1 ? "" : "S"} · ${project.milestoneTotal} MILESTONE${project.milestoneTotal === 1 ? "" : "S"}`}
        title={project.name}
        desc="里程碑 → 任务 → 子任务，进度自动汇总"
        actions={
          <>
            <Select
              size="small"
              value={project.status}
              options={STATUS_OPTIONS}
              onChange={(v) => setStatus.mutate(v)}
              style={{ width: 92 }}
              aria-label="项目状态"
            />
            <Button onClick={() => setProjModalOpen(true)}>编辑项目</Button>
            <Button variant="primary" onClick={() => addTask({ projectId })}>
              新建任务
            </Button>
          </>
        }
      />

      <EntityLinks sourceType="project" sourceId={project.id} />

      <section className="proj-hero">
        <div className="proj-kv">
          <span>
            下一步 <b>{project.nextAction ?? "还没写，点右上角「编辑项目」补上"}</b>
          </span>
          {project.dueDay && (
            <span>
              截止 <b>{project.dueDay}</b>
            </span>
          )}
          {project.entryUrl && (
            <a href={project.entryUrl} target="_blank" rel="noreferrer">
              入口 ↗
            </a>
          )}
          {project.note && (
            <span title={project.note}>
              备注 <b>{project.note}</b>
            </span>
          )}
        </div>
        <div className="proj-prog">
          <Bar value={project.progress / 100} />
          <span className="proj-prog-num">{project.progress}%</span>
        </div>
        <div className="proj-stats">
          <div className="proj-stat">
            <div className="k">TASKS DONE</div>
            <div className="v">
              {project.taskDone}
              <small>of {project.taskTotal}</small>
            </div>
          </div>
          <div className="proj-stat">
            <div className="k">IN PROGRESS</div>
            <div className="v">
              {project.doingCount}
              <small>进行中</small>
            </div>
          </div>
          <div className="proj-stat">
            <div className="k">MILESTONES</div>
            <div className="v">
              {project.milestoneDone}
              <small>of {project.milestoneTotal}</small>
            </div>
          </div>
          <div className="proj-stat">
            <div className="k">NET</div>
            <div className="v" style={{ color: project.profitYuan >= 0 ? "var(--green)" : "var(--red)" }}>
              {money(Math.round(project.profitYuan * 100), { sign: true })}
            </div>
          </div>
        </div>
      </section>

      <Panel
        no="01"
        title="里程碑与任务"
        count={`${tasks.length} 项`}
        className="mt-3"
        bodyClassName="panel-body-pad"
        extra={
          <Segmented
            value={view}
            onChange={setView}
            options={[
              { label: "列表", value: "list" },
              { label: "看板", value: "board" },
            ]}
          />
        }
      >
        <div className="filter-bar project-work-filters">
          <Input.Search
            allowClear
            placeholder="搜索工作项"
            value={taskSearch}
            onChange={(e) => setTaskSearch(e.target.value)}
            style={{ width: 220 }}
          />
          <Select
            allowClear
            placeholder="所有状态"
            value={taskStageFilter}
            onChange={setTaskStageFilter}
            style={{ width: 120 }}
            options={[{ value: "todo", label: "待办" }, { value: "doing", label: "进行中" }, { value: "done", label: "已完成" }]}
          />
          <Select
            allowClear
            placeholder="所有优先级"
            value={taskPriorityFilter}
            onChange={setTaskPriorityFilter}
            style={{ width: 130 }}
            options={[{ value: "high", label: "高优先级" }, { value: "normal", label: "普通优先级" }, { value: "low", label: "低优先级" }]}
          />
          <Select
            allowClear
            placeholder="所有里程碑"
            value={taskMilestoneFilter}
            onChange={setTaskMilestoneFilter}
            style={{ width: 160 }}
            options={milestones.map((m) => ({ value: m.id, label: m.title }))}
          />
          {sort.control}
          <span className="mono project-work-count">{visibleTasks.length} / {tasks.length} 项</span>
        </div>
        <div className="filter-bar" style={{ marginTop: 6 }}>
          <Select
            allowClear
            value={selectedSavedView}
            placeholder="已保存视图"
            style={{ minWidth: 150 }}
            onChange={applySavedView}
            options={savedViews.map((item) => ({ value: item.id, label: item.name }))}
          />
          <Input
            value={savedViewName}
            onChange={(event) => setSavedViewName(event.target.value)}
            onPressEnter={saveCurrentView}
            placeholder="视图名称"
            maxLength={40}
            style={{ width: 150 }}
          />
          <Button size="sm" onClick={saveCurrentView} disabled={!savedViewName.trim()}>保存当前筛选</Button>
          {selectedSavedView && (
            <Button
              size="sm"
              className="is-danger"
              onClick={() => {
                const selected = savedViews.find((item) => item.id === selectedSavedView);
                setSavedViews(savedViews.filter((item) => item.id !== selectedSavedView));
                setSelectedSavedView(undefined);
                if (selected) void message.success(`已删除视图「${selected.name}」`);
              }}
            >
              删除视图
            </Button>
          )}
          <span className="mono" style={{ marginLeft: "auto", fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
            保存到此项目
          </span>
        </div>
        {selectedTaskIds.size > 0 && view === "list" && (
          <div className="filter-bar" style={{ marginTop: 6, padding: "8px 10px", background: "var(--surface-2)", borderRadius: 8 }}>
            <b>{selectedTaskIds.size} 项已选</b>
            <Button size="sm" onClick={() => bulk({ stage: "todo", done: false })} disabled={bulkUpdate.isPending}>转为待办</Button>
            <Button size="sm" onClick={() => bulk({ stage: "doing", done: false })} disabled={bulkUpdate.isPending}>转为进行中</Button>
            <Button size="sm" onClick={() => bulk({ done: true })} disabled={bulkUpdate.isPending}>批量完成</Button>
            <Select
              placeholder="批量设优先级"
              style={{ width: 130 }}
              disabled={bulkUpdate.isPending}
              onChange={(priority: string) => bulk({ priority })}
              options={[{ value: "high", label: "高优先级" }, { value: "normal", label: "普通优先级" }, { value: "low", label: "低优先级" }]}
            />
            <Button size="sm" onClick={() => setSelectedTaskIds(new Set())}>清除选择</Button>
          </div>
        )}
        {empty ? (
          <div>
            <EmptyState code="EMPTY">还没有里程碑和任务，先把这件事拆开</EmptyState>
            <div style={{ display: "flex", justifyContent: "center", gap: 8, paddingBottom: 16 }}>
              <Button onClick={() => setMsModal({ open: true, editing: null })}>添加里程碑</Button>
              <Button variant="primary" onClick={() => addTask({ projectId })}>
                新建任务
              </Button>
            </div>
          </div>
        ) : visibleTasks.length === 0 ? (
          <EmptyState code="NO MATCH">没有符合条件的工作项，调整筛选条件试试</EmptyState>
        ) : view === "board" ? (
          <div className="kanban">
            {BOARD_COLUMNS.map((col, idx) => {
              const cards = top.filter((t) => columnOf(t) === col.key);
              return (
                <section
                  key={col.key}
                  className={`kb-col kb-col--${col.key} ${overCol === col.key ? "is-over" : ""}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (overCol !== col.key) setOverCol(col.key);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOverCol(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setOverCol(null);
                    const dragTaskId = dragId ?? Number(e.dataTransfer.getData(DRAG_MIME));
                    setDragId(null);
                    const task = tasks.find((t) => t.id === dragTaskId);
                    if (task) void moveTask(task, col.key);
                  }}
                >
                  <header className="kb-head">
                    <i className="kb-mark" />
                    {col.label}
                    <span className="kb-en">{col.en}</span>
                    <span className="kb-count">{cards.length}</span>
                  </header>
                  <div className="kb-body">
                    {cards.length === 0 && <div className="kb-empty">{dragId ? "松手放到这里" : "暂无任务"}</div>}
                    {cards.map((t) => {
                      const subs = childrenOf.get(t.id) ?? [];
                      const overdue = !t.doneAt && !!t.dueDay && t.dueDay < today;
                      return (
                        <div
                          key={t.id}
                          className={`kb-card ${t.doneAt ? "is-done" : ""} ${dragId === t.id ? "is-drag" : ""}`}
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.setData(DRAG_MIME, String(t.id));
                            e.dataTransfer.effectAllowed = "move";
                            setDragId(t.id);
                          }}
                          onDragEnd={() => {
                            setDragId(null);
                            setOverCol(null);
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                            <Check checked={Boolean(t.doneAt)} onChange={() => mut.toggle.mutate(t.id)} label={t.title} />
                            <button
                              type="button"
                              className="kb-title"
                              style={{ textAlign: "left", background: "transparent", border: 0, padding: 0, cursor: "pointer" }}
                              title="编辑"
                              onClick={() => setTaskModal({ open: true, editing: t })}
                            >
                              {t.title}
                            </button>
                          </div>
                          <div className="kb-meta">
                            <Priority level={t.priority} />
                            {t.milestone && <Chip tone="yellow">{t.milestone.title}</Chip>}
                            {subs.length > 0 && (
                              <span className="trow-subp">
                                {subs.filter((s) => s.doneAt).length}/{subs.length}
                              </span>
                            )}
                            {t.dueDay && (
                              <Link className="task-calendar-link" to={`/calendar?view=week&date=${t.dueDay}`} style={overdue ? { color: "var(--orange)" } : undefined}>
                                {t.dueDay.slice(5)} {timeLabel(t)}
                              </Link>
                            )}
                            {/* 触屏拖不了卡片：用左右按钮在列之间移 */}
                            <span className="kb-move">
                              <Button
                                variant="icon"
                                size="sm"
                                ariaLabel="移到上一列"
                                title="移到上一列"
                                disabled={idx === 0}
                                icon={<LeftOutlined />}
                                onClick={() => void moveTask(t, neighborCol(idx, -1))}
                              />
                              <Button
                                variant="icon"
                                size="sm"
                                ariaLabel="移到下一列"
                                title="移到下一列"
                                disabled={idx === BOARD_COLUMNS.length - 1}
                                icon={<RightOutlined />}
                                onClick={() => void moveTask(t, neighborCol(idx, 1))}
                              />
                            </span>
                          </div>
                          {subs.length > 0 && (
                            <div className="kb-subs">
                              {subs.map((s) => (
                                <div key={s.id} className={`kb-sub ${s.doneAt ? "is-done" : ""}`}>
                                  <Check checked={Boolean(s.doneAt)} onChange={() => mut.toggle.mutate(s.id)} label={s.title} />
                                  <span>{s.title}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        ) : (
          <>
            {groups.map(({ milestone: m, tasks: mTasks }) => {
              const overdue = !m.doneAt && !!m.dueDay && m.dueDay < today;
              return (
                <section key={m.id} className={`ms ${m.doneAt ? "is-done" : ""} ${overdue ? "is-overdue" : ""}`}>
                  <header className="ms-head">
                    <i className="ms-dot" />
                    <span className="ms-title">
                      {m.title}
                      {m.predecessorId != null && (
                        <small className="ms-dependency">依赖：{milestones.find((item) => item.id === m.predecessorId)?.title ?? "前置里程碑"}</small>
                      )}
                    </span>
                    <span className="ms-meta">
                      <Bar value={m.percent / 100} />
                      <span>
                        {m.taskDone}/{m.taskTotal}
                      </span>
                      {m.dueDay && <span className={overdue ? "is-over" : undefined}>{overdue ? "逾期 " : "截止 "}{m.dueDay.slice(5)}</span>}
                    </span>
                    <span className="ms-actions">
                      <Button size="sm" onClick={() => toggleMilestone.mutate(m)}>
                        {m.doneAt ? "撤销达成" : "标记达成"}
                      </Button>
                      <Button
                        variant="icon"
                        size="sm"
                        ariaLabel="编辑里程碑"
                        title="编辑里程碑"
                        icon={<EditOutlined />}
                        onClick={() => setMsModal({ open: true, editing: m })}
                      />
                      <Popconfirm
                        title="删除这个里程碑？"
                        description="它下面的任务会保留，只是变为未分组。"
                        okText="删除"
                        cancelText="取消"
                        okButtonProps={{ danger: true }}
                        onConfirm={() => removeMilestone.mutate(m)}
                      >
                        <Button variant="icon" size="sm" className="is-danger" ariaLabel="删除里程碑" title="删除" icon={<DeleteOutlined />} />
                      </Popconfirm>
                    </span>
                  </header>
                  {m.note && <div className="ms-note">{m.note}</div>}
                  <div className="ms-body">
                    {mTasks.length ? (
                      <TaskTree
                        nodes={buildTaskTree(mTasks)}
                        handlers={handlers}
                        selectedIds={selectedTaskIds}
                        onToggleSelection={toggleTaskSelection}
                      />
                    ) : (
                      <button type="button" className="trow trow-add is-btn" onClick={() => addTask({ projectId, milestoneId: m.id })}>
                        ＋ 这一阶段还没有任务，添加一个
                      </button>
                    )}
                  </div>
                </section>
              );
            })}

            {loose.length > 0 && (
              <section className="ms">
                <header className="ms-head">
                  <i className="ms-dot" />
                  <span className="ms-title">{groups.length ? "未分组" : "任务"}</span>
                  <span className="ms-meta">
                    {loose.filter((t) => !t.doneAt).length} 项未完成
                  </span>
                </header>
                <div className="ms-body">
                  <TaskTree
                    nodes={buildTaskTree(loose)}
                    handlers={handlers}
                    selectedIds={selectedTaskIds}
                    onToggleSelection={toggleTaskSelection}
                  />
                </div>
              </section>
            )}

            <button type="button" className="ms-add" style={{ width: "100%", border: 0, background: "transparent" }} onClick={() => setMsModal({ open: true, editing: null })}>
              <PlusOutlined /> 添加里程碑
            </button>
          </>
        )}
      </Panel>

      {entries.length > 0 && (
        <Panel
          no="02"
          title="项目收支"
          count={`${entries.length} 笔 · 收入 ${money(Math.round(project.incomeYuan * 100))} · 支出 ${money(Math.round(project.expenseYuan * 100))}`}
          className="mt-3"
        >
          {entries.slice(0, 60).map((e: LedgerEntry) => (
            <Row
              key={e.id}
              title={e.category}
              sub={`${e.spentOn}${e.memo ? ` · ${e.memo}` : ""}`}
              right={
                <span className="mono" style={{ color: e.kind === "income" ? "var(--green)" : "var(--text)" }}>
                  {e.kind === "income" ? "+" : "-"}
                  {money(Math.abs(e.cents))}
                </span>
              }
            />
          ))}
        </Panel>
      )}

      <TaskFormModal
        open={taskModal.open}
        editing={taskModal.editing}
        defaults={taskModal.defaults}
        parentCandidates={tasks}
        onClose={closeTaskModal}
        onSaved={closeTaskModal}
      />
      <MilestoneFormModal open={msModal.open} projectId={projectId} editing={msModal.editing} onClose={closeMsModal} />
      <ProjectFormModal open={projModalOpen} editing={project} onClose={() => setProjModalOpen(false)} onSaved={() => setProjModalOpen(false)} />
    </div>
  );
}

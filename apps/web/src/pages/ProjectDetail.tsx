import {toast} from "sonner";
import {offerReopen} from "../components/project/useTaskMutations";
import {ProjectOverview} from "../components/planning/Overview";
import { ProjectLedger } from "../components/project/ProjectLedger";
import {useDesk,readLocal,writeLocal} from "../components/workbench/context";
import {BoardDrag, BoardCard, DropColumn} from "../components/project/BoardDrag";
import { useFeedback, WorkspaceDialog, ConfirmAction, ActionMenu } from "@/components/ui/overlays";
import { TextInput, Textarea } from "@/components/ui/fields";
import { Combobox } from "@/components/ui/combobox";
import { TaskTimeline } from "../components/project/TaskTimeline";
import { ScheduleDialog, DependencyDialog } from "../components/project/TimelineEditor";
import { CyclePlanner, type Scope } from "../components/project/CyclePlanner";
import { timeLabel } from "../lib/calendar";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LucideTrash2, LucidePencil, LucideChevronLeft, LucidePlus, LucideChevronRight } from "lucide-react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { dayDiff, localDay } from "@lifeos/shared";
import { api, ApiError } from "../lib/api";
import { money } from "../lib/format";
import { download } from "../lib/markdown";
import { BOARD_COLUMNS, buildTaskTree, columnOf, sortTasks, type BoardColumn } from "../lib/task-tree";
import type { Milestone, ProjectDetail as ProjectDetailData, ProjectStatus, Task } from "../lib/types";
import { Bar, Button, Check, Chip, EmptyState, PageSkeleton, Priority, Segmented } from "../components/ui";
import { byDate, useDateSort, type DateOrder } from "../components/DateSort";
import { EntityLinks } from "../components/EntityLinks";
import { TaskFormModal, type TaskFormDefaults } from "../components/project/TaskFormModal";
import { TaskTree, type TaskTreeHandlers } from "../components/project/TaskTree";
import { BlockedBy } from "../components/project/BlockedBy";
import { PauseProject } from "../components/project/PauseProject";
import { MilestoneFormModal, ProjectFormModal, STATUS_OPTIONS } from "../components/project/ProjectFormModal";
import { usePersistedState, useTaskMutations } from "../components/project/useTaskMutations";


interface SavedProjectView {
  id: string;
  name: string;
  layout: "list" | "board" | "timeline";
  order?: DateOrder;
  search: string;
  stage?: string;
  priority?: string;
  milestoneId?: number;
  scope?: Scope;
}
const projectLayouts = new Set(["list", "board", "timeline"]);
const dateOrders = new Set(["default", "dueAsc", "dueDesc", "updatedAsc", "updatedDesc", "createdAsc", "createdDesc"]);
function validSavedView(value: unknown): value is SavedProjectView {
  if (!value || typeof value !== "object") return false;
  const view = value as SavedProjectView;
  const positiveId = (id: unknown) => Number.isSafeInteger(id) && Number(id) > 0;
  return typeof view.name === "string" && Boolean(view.name.trim()) && view.name.length <= 40 &&
    typeof view.search === "string" && view.search.length <= 2000 &&
    projectLayouts.has(view.layout) &&
    (view.order === undefined || dateOrders.has(view.order)) &&
    (view.stage === undefined || ["todo", "doing", "done"].includes(view.stage)) &&
    (view.priority === undefined || ["low", "normal", "high"].includes(view.priority)) &&
    (view.milestoneId === undefined || positiveId(view.milestoneId)) &&
    (view.scope === undefined || view.scope === "all" || view.scope === 0 || positiveId(view.scope));
}

/**
 * 项目工作区（/projects/:id）：项目 → 里程碑 → 任务 → 子任务。
 * 列表视图按里程碑分组展开任务树；看板视图按 待办 / 进行中 / 已完成 三列拖拽推进。
 */
export function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const projectId = Number(id);
  const {focus}=useDesk()
  const resumeKey="desk.project."+projectId;
  type Snapshot = Partial<SavedProjectView> & {scope?:Scope;top?:number;filters?:boolean};
  const [snapshot] = useState<Snapshot>(() => window.location.hash.startsWith("#ms-") ? {} : readLocal(resumeKey,{}));
  const valid = Number.isInteger(projectId) && projectId > 0;
  const navigate = useNavigate();
  const { message } = useFeedback();
  const qc = useQueryClient();
  const sort = useDateSort("ProjectDetail");

  const detail = useQuery({
    queryKey: ["project-detail", projectId],
    queryFn: () => api.get<ProjectDetailData>(`/projects/${projectId}?includeEntries=0`),
    enabled: valid,
    retry: false,
  });

  const [taskModal, setTaskModal] = useState<{ open: boolean; editing: Task | null; defaults?: TaskFormDefaults }>({
    open: false,
    editing: null,
  });
  const [msModal, setMsModal] = useState<{ open: boolean; editing: Milestone | null }>({ open: false, editing: null });
  const [projModalOpen, setProjModalOpen] = useState(false);
  const [pauseProject, setPauseProject] = useState(false);
  const [params, setParams] = useSearchParams();
  const historyId = Number(params.get("cycleHistory")) || undefined;
  const [preferredView, prefer] = usePersistedState<"list" | "board" | "timeline">("lifeos.project.view."+projectId,readLocal("lifeos.project.view","list"));
  const requestedLayout = params.get("view");
  const view = requestedLayout === "timeline" || requestedLayout === "board" || requestedLayout === "list"
    ? requestedLayout : preferredView;
  const setView = (next: SavedProjectView["layout"]) => {
    prefer(next);
    if (params.has("view")) {
      const updated = new URLSearchParams(params);
      updated.delete("view");
      setParams(updated, {replace:true});
    }
  };
  const [scope, setScope] = useState<Scope>(snapshot.scope ?? "all");
  const [filters, setFilters] = useState(snapshot.filters??false);
  const [multi, setMulti] = useState(false);
  const [info, setInfo] = useState(false);
  const [scheduleIds, schedule] = useState<number[]>([]);
  const [linkTask, link] = useState<Task>();
  const [splitTask, setSplitTask] = useState<Task>();
  const [lines, setLines] = useState("");
  const [taskSearch, setTaskSearch] = useState(snapshot.search??"");
  const [taskStageFilter, setTaskStageFilter] = useState<string | undefined>(snapshot.stage);
  const [taskPriorityFilter, setTaskPriorityFilter] = useState<string | undefined>(snapshot.priority);
  const [taskMilestoneFilter, setTaskMilestoneFilter] = useState<number | undefined>(snapshot.milestoneId);
  const [savedViews, setSavedViews] = usePersistedState<SavedProjectView[]>(`lifeos.project.savedViews.${projectId}`, []);
  const [savedViewName, setSavedViewName] = useState("");
  const [selectedSavedView, setSelectedSavedView] = useState<string>();
  const [viewTransfer, setViewTransfer] = useState(false);
  const [viewImport, setViewImport] = useState<{ layout: SavedProjectView["layout"]; views: SavedProjectView[] }>();
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<number>>(() => new Set());
  const expansion = useState<Set<number>>(() => new Set());
  const [reviewCompletion, setReviewCompletion] = useState(false);
  const [assignment, setAssignment] = useState<{ ids: number[]; cycleId: number }>();
  const [dragId, setDragId] = useState<number | null>(null);

  const data = detail.data;
  const project = data?.project;
  const tasks = useMemo(() => (data ? byDate(sortTasks(data.tasks), sort.order) : []), [data, sort.order]);
  useEffect(() => {
    if (!data) return;
    const section = params.get("section");
    const selector = /^#ms-\d+$/.test(window.location.hash) ? window.location.hash : section === "cycles" ? ".cycles" : section === "overview" ? ".project-summary" :
      requestedLayout ? ".project-tools" : null;
    if (!selector) return;
    const frame = requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>("#content " + selector);
      if (!target) return;
      target.tabIndex = -1;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [params, requestedLayout, !!data]);
  const milestones = byDate(data?.milestones ?? [], sort.order);
  const cycles = data?.cycles ?? [];
  const visibleTasks = useMemo(() => {
    const query = taskSearch.trim().toLocaleLowerCase();
    return tasks.filter((task) => {
      if (scope === 0 && (task.doneAt || task.cycleId)) return false;
      if (scope !== "all" && scope !== 0 && task.cycleId !== scope) return false;
      if (query && !`${task.title} ${task.notes ?? ""} ${task.tag ?? ""}`.toLocaleLowerCase().includes(query)) return false;
      if (taskStageFilter === "done" && !task.doneAt) return false;
      if (taskStageFilter === "todo" && (task.doneAt || task.stage === "doing")) return false;
      if (taskStageFilter === "doing" && (task.doneAt || task.stage !== "doing")) return false;
      if (taskPriorityFilter && task.priority !== taskPriorityFilter) return false;
      if (taskMilestoneFilter != null && task.milestoneId !== taskMilestoneFilter) return false;
      return true;
    });
  }, [tasks, scope, taskSearch, taskStageFilter, taskPriorityFilter, taskMilestoneFilter]);

  const cycleNames = new Map(cycles.map(c => [c.id, c.name]));
  const cycleEnds = new Map(cycles.map(c => [c.id, c.endDay]));
  const overruns = (ids: number[], cycleId: number) => {
    const end = cycleEnds.get(cycleId);
    if (!end) return [];
    const selected = new Set(ids);
    return tasks.flatMap(task => task.dueDay && task.dueDay > end && selected.has(task.id)
      ? [{ task, days: dayDiff(end, task.dueDay) }] : []);
  };
  const assignmentOverruns = assignment ? overruns(assignment.ids, assignment.cycleId) : [];
  const visibleIds = new Set(visibleTasks.map(t => t.id));
  const visibleParents = new Map(visibleTasks.map(t => [t.id, t.parentId]));
  const hiddenSelections = [...selectedTaskIds].filter(id => {
    if (!visibleIds.has(id)) return true;
    if (view !== "list") return false;
    let parent = visibleParents.get(id);
    while (parent && visibleIds.has(parent)) {
      if (!expansion[0].has(parent)) return true;
      parent = visibleParents.get(parent);
    }
    return false;
  }).length;
  const orphanParentTitle = (t: Task) => t.parentId && !visibleIds.has(t.parentId) ? t.parent?.title : undefined;
  const mut = useTaskMutations();
  const invalidateAll = () => {
    mut.refresh();
    for (const key of ["milestones", "project-detail", "projects"]) void qc.invalidateQueries({ queryKey: [key] });
  };
  const fail = (e: Error) => void message.error(e.message);

  useEffect(() => {
    setMulti(false);
    setSelectedTaskIds(new Set());
  }, [projectId, scope, taskSearch, taskStageFilter, taskPriorityFilter, taskMilestoneFilter, view]);

  useEffect(()=>{
    if(!project)return
    const recent=readLocal<{id:number;name:string}[]>("recent",[])
    writeLocal("recent",[{id:projectId,name:project.name},...recent.filter(p=>p.id!==projectId)].slice(0,8))
  },[projectId,project?.name])
  useEffect(()=>{
    if(!data)return
    if(scope&&scope!=="all"&&!data.cycles.some(c=>c.id===scope&&!c.closedAt))setScope("all")
    if(taskMilestoneFilter&&!data.milestones.some(m=>m.id===taskMilestoneFilter))setTaskMilestoneFilter(undefined)
  },[data,scope,taskMilestoneFilter])
  useEffect(()=>{
    if(!project)return
    const main=document.getElementById("content")
    if(snapshot.top&&main)main.scrollTop=snapshot.top
  },[project?.id])
  useEffect(()=>{
    const main=document.getElementById("content")
    if(!main||!project)return
    const sync=()=>writeLocal(resumeKey,{scope,filters,search:taskSearch,stage:taskStageFilter,priority:taskPriorityFilter,milestoneId:taskMilestoneFilter,top:main.scrollTop})
    sync()
    main.addEventListener("scroll",sync,{passive:true})
    return ()=>main.removeEventListener("scroll",sync)
  },[project?.id,scope,filters,taskSearch,taskStageFilter,taskPriorityFilter,taskMilestoneFilter,resumeKey])

  const changeScope = (target: Scope) => {
    setScope(target);
    setTaskSearch("");
    setTaskStageFilter(undefined);
    setTaskPriorityFilter(undefined);
    setTaskMilestoneFilter(undefined);
    setSelectedSavedView(undefined);
    setSelectedTaskIds(new Set());
  };
  const assign = useMutation({
    mutationFn: ({cycleId, ids}: {cycleId: number; ids: number[]}) => api.post(`/projects/${projectId}/cycles/assign`, {
      ids, cycleId: cycleId || null,
    }),
    onSuccess: (_, {cycleId: target, ids}) => {
      invalidateAll();
      if (ids.length > 1) changeScope(target);
      setSelectedTaskIds(new Set());
      setMulti(false);
      setAssignment(undefined);
      void message.success(target ? "已排入「" + cycleNames.get(target) + "」" : "已移回待办池");
    },
    onError: fail,
  });
  const assignTasks = (ids: number[], cycleId: number) => {
    if (assign.isPending) return;
    if (overruns(ids, cycleId).length) setAssignment({ ids, cycleId });
    else assign.mutate({ ids, cycleId });
  };

  const bulkUpdate = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post<{ updated: number;token:string }>("/tasks/batch", body),
    onSuccess: (result) => {
      setSelectedTaskIds(new Set());
      invalidateAll();
      toast(`已批量更新 ${result.updated} 项`,{duration:15000,action:{label:"撤销批量操作",onClick:async()=>{
try{await api.post("/tasks/batch/"+result.token+"/undo",{});invalidateAll();toast.success("已恢复批量操作前的状态")}
catch(e){fail(e as Error)}
}}});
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
      scope,
    };
    setSavedViews(existing ? savedViews.map((item) => item.id === existing.id ? saved : item) : [...savedViews, saved]);
    setSelectedSavedView(saved.id);
    setSavedViewName("");
    void message.success(`已保存视图「${name}」`);
  };

  const applySavedView = (id?: string) => {
    const saved = savedViews.find((item) => item.id === id);
    if (!saved) { setSelectedSavedView(undefined); return; }
    setView(saved.layout);
    if (saved.scope !== undefined) {
      const available = saved.scope === "all" || saved.scope === 0 || cycleEnds.has(saved.scope) && cycles.some(c => c.id === saved.scope && !c.closedAt);
      if (!available) {
        void message.info("原迭代已关闭或不存在，已打开全部任务");
      }
      changeScope(available ? saved.scope : "all");
    }
    setSelectedSavedView(id);
    sort.setOrder(saved.order ?? "default");
    setTaskSearch(saved.search);
    setTaskStageFilter(saved.stage);
    setTaskPriorityFilter(saved.priority);
    setTaskMilestoneFilter(saved.milestoneId);
  };

  const tagViewFile = () => ({
    type: "lifeos-project-view-settings", version: 1, projectId, createdAt: project?.createdAt,
  });
  const readViewFile = async (file?: File) => {
    setViewImport(undefined);
    if (!file) return;
    try {
      if (file.size > 256_000) throw Error("视图设置文件太大");
      const content = JSON.parse(await file.text());
      const tag = tagViewFile();
      if (!content || content.type !== tag.type || content.version !== tag.version ||
          content.projectId !== tag.projectId || content.createdAt !== tag.createdAt ||
          !projectLayouts.has(content.layout) || !Array.isArray(content.views) || !content.views.every(validSavedView)) {
        throw Error("请选择同一项目导出的视图设置");
      }
      const names = new Set(savedViews.map(item => item.name));
      const views: SavedProjectView[] = [];
      for (const item of content.views as SavedProjectView[]) {
        const name = item.name.trim();
        if (names.has(name)) continue;
        names.add(name);
        const { layout, order, search, stage, priority, milestoneId, scope } = item;
        views.push({ id: "import:" + name, name, layout, order, search, stage, priority, milestoneId, scope });
      }
      setViewImport({ layout: content.layout, views });
    } catch (error) {
      void message.error(error instanceof Error ? error.message : "无法读取视图设置");
    }
  };

  const toggleTaskSelection = (task: Task) => {
    if (selectedTaskIds.size >= 200 && !selectedTaskIds.has(task.id)) {
      void message.warning("一次最多选择 200 项任务");
      return;
    }
    setSelectedTaskIds((previous) => {
      const next = new Set(previous);
      if (next.has(task.id)) next.delete(task.id);
      else next.add(task.id);
      return next;
    });
  };

  const bulk = (patch: Record<string, unknown>) => bulkUpdate.mutate({ ids: [...selectedTaskIds], ...patch });

  const children = lines.split("\n").map(t => t.trim()).filter(Boolean);
  const existingChildTitles = new Set(tasks.filter(t => t.parentId === splitTask?.id).map(t => t.title.toLocaleLowerCase()));
  const childTitleCounts = new Map<string, number>();
  for (const title of children) {
    const key = title.toLocaleLowerCase();
    childTitleCounts.set(key, (childTitleCounts.get(key) ?? 0) + 1);
  }
  const childErrors = children.map(title => {
    const key = title.toLocaleLowerCase();
    if (title.length > 200) return "标题超过 200 字";
    if (existingChildTitles.has(key) || (childTitleCounts.get(key) ?? 0) > 1) return "标题重复";
    return "";
  });
  const split = useMutation({
    mutationFn: (id: number) => api.post(`/tasks/${id}/split`, {titles: children}),
    onSuccess: () => {
      invalidateAll();
      setSplitTask(undefined);
      void message.success(`已添加 ${children.length} 个子任务`);
    },
    onError: fail,
  });
  const taskMenu = (task: Task, add?: () => void) => {
    const targets = cycles.filter(c => !c.closedAt && c.id !== task.cycleId);
    const assignCycle = (cycleId: number) => assignTasks([task.id], cycleId);
    return <ActionMenu menu={{items: [
      ...(!task.doneAt?[{key:"focus",label:"开始专注",onClick:()=>focus(task.id)}]:[]),
      {key:"dates", label:"排期与里程碑", onClick: () => schedule([task.id])},
      {key:"links", label:"前后置关联", onClick: () => link(task)},
      ...(!task.doneAt ? [
        { key: "stage", label: task.stage === "doing" ? "退回待办" : "开始任务", onClick: () => mut.setStage.mutate({task, stage: task.stage === "doing" ? "todo" : "doing"}) },
        { key: "split", label: "拆分任务", onClick: () => { setLines(""); setSplitTask(task); } },
        ...(targets.length || task.cycleId ? [{ key: "cycle", label: "安排迭代", children: [
          ...targets.map(c => ({key: String(c.id), label: c.name, onClick: () => assignCycle(c.id)})),
          ...(task.cycleId ? [{key:"pool", label:"移回待办池", onClick: () => assignCycle(0)}] : []),
        ] }] : []),
      ] : []),
      ...(add ? [{key:"add", label:"添加子任务", onClick: add}] : []),
      {key:"edit", label:"编辑任务", onClick: () => setTaskModal({open:true, editing:task})},
      {key:"delete", danger:true, label:"删除任务", onClick: () => mut.reviewRemoval.mutate({id:task.id})},
    ]}}><button type="button" className="project-more" aria-label={"任务操作 " + task.title}>•••</button></ActionMenu>;
  };

  const handlers: TaskTreeHandlers = {
    renderActions: taskMenu,
    onTaskDrag: multi || assign.isPending ? undefined : setDragId,
    onToggleDone: (t) => void moveTask(t, t.doneAt ? t.stage ?? "todo" : "done"),
    onStage: (t, stage) => mut.setStage.mutate({ task: t, stage }),
    onEdit: (t) => setTaskModal({ open: true, editing: t }),
    onDelete: (t) => mut.reviewRemoval.mutate({id:t.id}),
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
    mutationFn: (body: { status: ProjectStatus; holdTaskIds?: number[] }) =>
      api.patch<ProjectDetailData["project"]>(`/projects/${projectId}`, body),
    onSuccess: () => { setPauseProject(false); invalidateAll(); },
    onError: fail,
  });

  /* ───────── 看板 ───────── */
  const taskById = new Map(tasks.map(task => [task.id, task]));
  const parentPath = (task: Task) => {
    const parents: string[] = [];
    for (let parent = task.parentId ? taskById.get(task.parentId) : undefined;
      parent; parent = parent.parentId ? taskById.get(parent.parentId) : undefined) {
      parents.unshift(parent.title);
    }
    return parents.join(" / ");
  };
  const childrenOf = useMemo(() => {
    const map = new Map<number, Task[]>();
    for (const t of visibleTasks) {
      if (t.parentId == null) continue;
      map.set(t.parentId, [...(map.get(t.parentId) ?? []), t]);
    }
    return map;
  }, [visibleTasks]);

  // 行跨列时原按钮会卸载。只在焦点确实丢失时恢复，不抢走后续输入。
  const pendingMoves = useRef(new Set<number>());
  const saveStage = async (task: Task, to: BoardColumn, keepCompletedParentIds?: number[]) => {
    if (columnOf(task) === to || pendingMoves.current.has(task.id)) return;
    pendingMoves.current.add(task.id);
    const origin = document.activeElement;
    try {
      if(!task.doneAt && to!=="done"){
        await mut.setStage.mutateAsync({task,stage:to});
      }else{
      const result = await api.post<{updated: number;undoVersion?:string}>("/tasks/bulk-update", {
        ids: [task.id], done: to === "done", stage: to === "done" ? undefined : to, keepCompletedParentIds,
      });
      if (!result.updated) throw new Error("任务不存在，请刷新项目");
      offerReopen(qc,task.id,result.undoVersion);
      await mut.refresh();
      }
      requestAnimationFrame(() => {
        if (origin && !origin.isConnected && document.activeElement === document.body) focusTask(task.id);
      });
    } catch (e) {
      fail(e as Error);
    } finally {
      pendingMoves.current.delete(task.id);
    }
  };
  const moveTask = (task: Task, to: BoardColumn) => task.doneAt && to !== "done"
    ? mut.confirmReopen(task.id, keep => saveStage(task, to, keep))
    : saveStage(task, to);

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

  const createButton = useRef<HTMLButtonElement>(null);
  const [savedId, setSavedId] = useState<number>();
  const [formClosed, setFormClosed] = useState(true);
  const focusTask = (id: number) => {
    const check = document.querySelector<HTMLButtonElement>(`.project-space [data-task-check="${id}"]`);
    (check ?? createButton.current)?.focus();
  };
  useEffect(() => {
    if (!savedId || !formClosed || detail.isFetching) return;
    focusTask(savedId);
    setSavedId(undefined);
  }, [savedId, formClosed, detail.isFetching]);

  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || e.keyCode === 229 ||
          e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.key !== "n") return;
      if (!(e.target instanceof HTMLElement) || e.target.isContentEditable ||
          e.target.closest("input, textarea, select, [role=combobox], [role=menu], [role=dialog]") ||
          (e.target !== document.body && !e.target.closest("#content")) ||
          document.querySelector(".work-window, .work-menu, .work-list")) return;
      e.preventDefault();
      createButton.current?.click();
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  // 以下早退都放在全部 hook 之后
  if (!valid || (detail.isError && !data)) {
    const status = detail.error instanceof ApiError ? detail.error.status : undefined;
    const missing = !valid || status === 404;
    return (
      <div className="panel" style={{ marginTop: 14 }}>
        <EmptyState code={missing ? "NOT FOUND" : status ? "HTTP " + status : "OFFLINE"}>
          {missing ? "项目不存在，可能已被删除" : status ? "服务器未能加载项目，请稍后重试" : "无法连接服务，请检查网络后重试"}
        </EmptyState>
        <div style={{ display: "flex", gap: 8, justifyContent: "center", paddingBottom: 18 }}>
          {!missing && <Button onClick={() => void detail.refetch()}>重试</Button>}
          <Button onClick={() => navigate("/projects")}>返回项目档案</Button>
        </div>
      </div>
    );
  }
  if (!data || !project) return <PageSkeleton shape="rows" />;

  const addTask = (defaults?: TaskFormDefaults) => setTaskModal({ open: true, editing: null, defaults: { ...defaults, cycleId: typeof scope === "number" && scope > 0 ? scope : undefined } });

  return (
    <div className="project-space">
      <button type="button" className="proj-back" onClick={() => navigate("/projects")}>
        <LucideChevronLeft /> 项目档案
      </button>
      <header className="project-heading">
        <h1>{project.name}</h1>
        <Button asChild><Link to={`/projects/${projectId}/wiki`}>项目资料</Link></Button>
        <Button onClick={() => setInfo(true)}>项目详情</Button>
        <Button ref={createButton} variant="primary" aria-keyshortcuts="N" title="新建任务 (N)" onClick={() => addTask({ projectId })}>新建任务 <kbd>N</kbd></Button>
      </header>
      <div className="project-summary">
        <span>{STATUS_OPTIONS.find(o => o.value === project.status)?.label}</span>
        <Bar value={project.progress / 100} />
        <span>{project.taskDone} / {project.taskTotal} 末级任务完成</span>
        {project.nextAction && <span>下一步　{project.nextAction}</span>}
      </div>
      <ProjectOverview key={project.id} project={project} tasks={tasks} nextTaskId={data.nextTaskId??null}/>
      <BoardDrag task={tasks.find(t => t.id === dragId)} setTask={setDragId} move={moveTask}
        assign={(id,cycleId) => assignTasks([id],cycleId)}>
      <section className="panel project-desk">
        <CyclePlanner key={projectId + ":" + (historyId ?? "")} projectId={projectId} tasks={tasks} cycles={cycles}
          scope={scope} change={changeScope} assignTasks={assignTasks} historyId={historyId}
          clearHistory={() => {
            const next = new URLSearchParams(params);
            next.delete("cycleHistory");
            setParams(next, {replace:true});
          }}
          dragging={tasks.find(t => t.id === dragId && !t.doneAt)}
          drop={(id, cycleId) => {
            setDragId(null);
            assignTasks([id], cycleId);
          }} />
        <div className="project-content">
        <div className="project-tools">
          <b>{scope === "all" ? "全部任务" : scope === 0 ? "待办池" : cycleNames.get(scope)} <small>{visibleTasks.length}</small></b>
          <Segmented value={view} onChange={setView} options={[{ label: "列表", value: "list" }, { label: "看板", value: "board" }, { label: "时间线", value: "timeline" }]} />
          <TextInput allowClear placeholder="搜索任务" value={taskSearch} onChange={e => setTaskSearch(e.target.value)} />
          <Button size="sm" aria-expanded={filters} onClick={() => setFilters(!filters)}>
            筛选{[taskStageFilter, taskPriorityFilter, taskMilestoneFilter, sort.order !== "default"].filter(Boolean).length || ""} {filters ? "▴" : "▾"}
          </Button>
          {view === "list" ? <Button size="sm" aria-pressed={multi} onClick={() => { setMulti(!multi); setSelectedTaskIds(new Set()); }}>{multi ? "取消" : "多选"}</Button> : <span className="multi-space" aria-hidden="true" />}
        </div>
        {filters && <div className="project-filter-box">
        <div className="filter-bar project-work-filters">
          <Combobox
            allowClear
            placeholder="所有状态"
            value={taskStageFilter}
            onChange={setTaskStageFilter}
            style={{ width: 120 }}
            options={[{ value: "todo", label: "待办" }, { value: "doing", label: "进行中" }, { value: "done", label: "已完成" }]}
          />
          <Combobox
            allowClear
            placeholder="所有优先级"
            value={taskPriorityFilter}
            onChange={setTaskPriorityFilter}
            style={{ width: 130 }}
            options={[{ value: "high", label: "高优先级" }, { value: "normal", label: "普通优先级" }, { value: "low", label: "低优先级" }]}
          />
          <Combobox
            allowClear
            placeholder="所有里程碑"
            value={taskMilestoneFilter}
            onChange={setTaskMilestoneFilter}
            style={{ width: 160 }}
            options={milestones.map((m) => ({ value: m.id, label: m.title }))}
          />
          {sort.control}
          <Button size="sm" onClick={() => { changeScope(scope); sort.setOrder("default"); }}>重置</Button>
        </div>
        <div className="filter-bar" style={{ marginTop: 6 }}>
          <Combobox
            allowClear
            value={selectedSavedView}
            placeholder="已保存视图"
            style={{ minWidth: 150 }}
            onChange={applySavedView}
            options={savedViews.map((item) => ({ value: item.id, label: item.name }))}
          />
          <TextInput
            value={savedViewName}
            onChange={(event) => setSavedViewName(event.target.value)}
            onPressEnter={saveCurrentView}
            placeholder="视图名称"
            maxLength={40}
            style={{ width: 150 }}
          />
          <Button size="sm" onClick={saveCurrentView} disabled={!savedViewName.trim()}>保存当前筛选</Button>
          <Button size="sm" onClick={() => { setViewImport(undefined); setViewTransfer(true); }}>迁移视图</Button>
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
        </div>
        </div>}
        {selectedTaskIds.size > 0 && view !== "board" && (
          <div className="filter-bar" style={{ marginTop: 6, padding: "8px 10px", background: "var(--surface-2)", borderRadius: 8 }}>
            <b>{selectedTaskIds.size} 项已选</b>
            {hiddenSelections > 0 && <small>{hiddenSelections} 项当前隐藏</small>}
            <Button size="sm" onClick={() => schedule([...selectedTaskIds])}>排期与里程碑</Button>
            <Combobox placeholder="排入迭代" value={undefined} style={{ minWidth: 150 }}
              disabled={assign.isPending || selectedTaskIds.size > 200} onChange={(id: number) => assignTasks([...selectedTaskIds], id)}
              options={[...cycles.filter(c => !c.closedAt).map(c => ({ value: c.id, label: c.name })), { value: 0, label: "移出迭代" }]} />
            <ActionMenu disabled={bulkUpdate.isPending} menu={{items:[
              {key:"todo", label:"转为待办", onClick: () => bulk({stage:"todo",done:false})},
              {key:"doing", label:"转为进行中", onClick: () => bulk({stage:"doing",done:false})},
              {key:"done", label:"批量完成", onClick: () => setReviewCompletion(true)},
              {key:"priority", label:"设优先级", children:["high","normal","low"].map((priority,i) => ({
                key:priority, label:["高","普通","低"][i], onClick: () => bulk({priority}),
              }))},
            ]}}><Button size="sm">更多 ▾</Button></ActionMenu>
            <Button size="sm" onClick={() => setSelectedTaskIds(new Set())}>清除选择</Button>
          </div>
        )}
        {view === "timeline" && tasks.length > 0 ? (
          <TaskTimeline key={projectId + "-" + scope} projectId={projectId} visible={visibleTasks} tasks={tasks} milestones={milestones}
            selected={selectedTaskIds} toggle={toggleTaskSelection} complete={handlers.onToggleDone} edit={handlers.onEdit} schedule={schedule} link={link}
            initial={cycles.find(c => c.id === scope)?.startDay} milestone={editing => setMsModal({open:true, editing})} />
        ) : empty ? (
          <div>
            <EmptyState code="EMPTY">还没有里程碑和任务，先把这件事拆开</EmptyState>
            <div style={{ display: "flex", justifyContent: "center", gap: 8, paddingBottom: 16 }}>
              <Button onClick={() => setMsModal({ open: true, editing: null })}>添加里程碑</Button>
              <Button variant="primary" onClick={() => addTask({ projectId })}>
                新建任务
              </Button>
            </div>
          </div>
        ) : visibleTasks.length === 0 && !(view === "list" && scope === "all" && milestones.length && (!tasks.length || window.location.hash.startsWith("#ms-"))) ? (
          <EmptyState code="NO MATCH">{scope === "all" ? "没有符合条件的工作项" : scope === 0 ? "暂无待排期工作项" : "暂无匹配任务，可从待办池排期或新建任务"}</EmptyState>
        ) : view === "board" ? (
          <div className="kanban">
            {BOARD_COLUMNS.map((col, idx) => {
              const cards = visibleTasks.filter(t => columnOf(t) === col.key);
              return (
                <DropColumn key={col.key} column={col.key}>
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
                      const path = parentPath(t);
                      const overdue = !t.doneAt && !!t.dueDay && t.dueDay < today;
                      return (
                        <BoardCard key={t.id} task={t}>
                          <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                            <Check taskId={t.id} checked={Boolean(t.doneAt)} onChange={() => handlers.onToggleDone(t)} label={t.title} />
                            <button
                              type="button"
                              className="kb-title"
                              style={{ textAlign: "left", background: "transparent", border: 0, padding: 0, cursor: "pointer" }}
                              title="编辑"
                              onClick={() => setTaskModal({ open: true, editing: t })}
                            >
                              {t.title}
                            </button>
                            {taskMenu(t)}
                          </div>
                          {path && <small className="kb-parent-path" title={path}>{path}</small>}
                          <div className="kb-meta">
                            <Priority level={t.priority} />
                            {t.completedWithOpenChildren && <Chip tone="yellow">交付例外</Chip>}
                            <BlockedBy task={t} />
                            {t.cycleId && <Chip tone="yellow">{cycleNames.get(t.cycleId)}</Chip>}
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
                                icon={<LucideChevronLeft />}
                                onClick={() => void moveTask(t, neighborCol(idx, -1))}
                              />
                              <Button
                                variant="icon"
                                size="sm"
                                ariaLabel="移到下一列"
                                title="移到下一列"
                                disabled={idx === BOARD_COLUMNS.length - 1}
                                icon={<LucideChevronRight />}
                                onClick={() => void moveTask(t, neighborCol(idx, 1))}
                              />
                            </span>
                          </div>
                        </BoardCard>
                      );
                    })}
                  </div>
                </DropColumn>
              );
            })}
          </div>
        ) : (
          <>
            {groups.map(({ milestone: m, tasks: mTasks }) => {
              if (scope !== "all" && !mTasks.length) return null;
              const overdue = !m.doneAt && !!m.dueDay && m.dueDay < today;
              return (
                <section id={"ms-"+m.id} key={m.id} className={`ms ${m.doneAt ? "is-done" : ""} ${overdue ? "is-overdue" : ""}`}>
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
                        icon={<LucidePencil />}
                        onClick={() => setMsModal({ open: true, editing: m })}
                      />
                      <ConfirmAction
                        title="删除这个里程碑？"
                        description="它下面的任务会保留，只是变为未分组。"
                        okText="删除"
                        cancelText="取消"
                        okButtonProps={{ danger: true }}
                        onConfirm={() => removeMilestone.mutate(m)}
                      >
                        <Button variant="icon" size="sm" className="is-danger" ariaLabel="删除里程碑" title="删除" icon={<LucideTrash2 />} />
                      </ConfirmAction>
                    </span>
                  </header>
                  {m.note && <div className="ms-note">{m.note}</div>}
                  <div className="ms-body">
                    {mTasks.length ? (
                      <TaskTree
                        nodes={buildTaskTree(mTasks)}
                        handlers={handlers}
                        orphanParentTitle={orphanParentTitle} cycleNames={scope === "all" ? cycleNames : undefined}
                        selectedIds={selectedTaskIds} expansion={expansion}
                        onToggleSelection={multi ? toggleTaskSelection : undefined}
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
                    orphanParentTitle={orphanParentTitle} cycleNames={scope === "all" ? cycleNames : undefined}
                    selectedIds={selectedTaskIds} expansion={expansion}
                    onToggleSelection={multi ? toggleTaskSelection : undefined}
                  />
                </div>
              </section>
            )}

            <button type="button" className="ms-add" style={{ width: "100%", border: 0, background: "transparent" }} onClick={() => setMsModal({ open: true, editing: null })}>
              <LucidePlus /> 添加里程碑
            </button>
          </>
        )}
        </div>
      </section>
      </BoardDrag>
      {scheduleIds.length > 0 && <ScheduleDialog projectId={projectId} ids={scheduleIds} milestones={milestones}
        tasks={tasks} cycleNames={cycleNames} close={() => schedule([])} />}
      {assignment && <WorkspaceDialog open title="核对迭代与截止日"
        onCancel={() => setAssignment(undefined)} confirmLoading={assign.isPending}
        okText={assignmentOverruns.length ? "保留截止日并分配" : "确认分配"}
        onOk={() => assign.mutate(assignment)}>
        <Combobox aria-label="改选迭代" value={assignment.cycleId}
          options={cycles.filter(c => !c.closedAt).map(c => ({value:c.id,label:c.name}))}
          onChange={cycleId => setAssignment({ ...assignment, cycleId })} />
        {assignmentOverruns.length ? <ul>
          {assignmentOverruns.map(({task, days}) => <li key={task.id}>
            {task.title} · 截止 {task.dueDay} · 超出 {days} 天
            <Button size="sm" onClick={() => { setAssignment(undefined); schedule([task.id]); }}>调整日期</Button>
          </li>)}
        </ul> : <p>所选任务的截止日均在迭代结束日以内。</p>}
      </WorkspaceDialog>}
      {viewTransfer && <WorkspaceDialog open title="迁移项目视图"
        onCancel={() => { setViewTransfer(false); setViewImport(undefined); }}
        okText="导入设置" okButtonProps={{disabled: !viewImport}}
        onOk={() => {
          if (!viewImport) return;
          setSavedViews([...savedViews, ...viewImport.views]);
          setView(viewImport.layout);
          setViewTransfer(false);
          void message.success(`已导入布局与 ${viewImport.views.length} 个新视图`);
        }}>
        <p>视图设置保存在当前浏览器。导入后会应用文件中的布局，本机同名视图保留。</p>
        <Button size="sm" onClick={() => download(
          `lifeos-project-${projectId}-views.json`,
          new Blob([JSON.stringify({ ...tagViewFile(), layout: view, views: savedViews }, null, 2)], {type:"application/json"}),
        )}>导出视图设置</Button>
        <label className="block my-3">导入文件
          <input type="file" accept=".json,application/json" onChange={event => void readViewFile(event.target.files?.[0])} />
        </label>
        {viewImport && <p>将添加 {viewImport.views.length} 个新视图。</p>}
      </WorkspaceDialog>}
      {reviewCompletion && <WorkspaceDialog open title={`核对完成的 ${selectedTaskIds.size} 项任务`}
        onCancel={() => setReviewCompletion(false)} okText="确认批量完成" onOk={() => {
          setReviewCompletion(false);
          bulk({done:true});
        }}>
        <p>清单包含折叠和筛选后隐藏的已选任务。</p>
        <ul className="max-h-64 overflow-auto">
          {tasks.filter(t => selectedTaskIds.has(t.id)).map(t => <li key={t.id}>{t.title}{t.doneAt ? " · 已完成" : ""}</li>)}
        </ul>
      </WorkspaceDialog>}
      {linkTask && <DependencyDialog projectId={projectId} task={linkTask} tasks={tasks} close={() => link(undefined)} />}
      <WorkspaceDialog title={"拆分任务 · " + (splitTask?.title ?? "")} open={!!splitTask} onCancel={() => setSplitTask(undefined)} confirmLoading={split.isPending} okText={children.length ? "创建 " + children.length + " 个子任务" : "创建子任务"}
        cancelText="取消" okButtonProps={{disabled: !children.length || children.length > 50 || childErrors.some(Boolean)}}
        onOk={() => splitTask && split.mutate(splitTask.id)}>
        <Textarea autoFocus rows={6} placeholder="每行一个子任务，最多 50 项" value={lines} onChange={e => setLines(e.target.value)} />
        {children.length > 0 && <ol aria-label="子任务预览" className="max-h-48 list-decimal overflow-auto pl-6">
          {children.map((title, index) => <li key={index} className="break-all">
            {title}{childErrors[index] && <strong> · {childErrors[index]}</strong>}
          </li>)}
        </ol>}
        <small>子任务继承当前里程碑和迭代，可单独调整排期。</small>
      </WorkspaceDialog>
      {pauseProject && <PauseProject projectId={projectId} pending={setStatus.isPending}
        cancel={() => setPauseProject(false)} accept={holdTaskIds => setStatus.mutate({status:"paused",holdTaskIds})} />}
      <WorkspaceDialog title="项目详情" open={info && !pauseProject} width={780} onCancel={() => setInfo(false)} footer={null}>
        <div className="cycle-row">
          <Combobox aria-label="项目状态" value={project.status} options={STATUS_OPTIONS} onChange={(status: ProjectStatus) => {
            if (status === "paused" && project.status !== "paused") setPauseProject(true);
            else setStatus.mutate({status});
          }} />
          <Button onClick={() => { setInfo(false); setProjModalOpen(true); }}>编辑项目</Button>
        </div>
      <EntityLinks sourceType="project" sourceId={project.id} />
      <section className="proj-hero">
        <div className="proj-kv">
          <span>
            下一步 <b>{project.nextAction ?? "尚未填写"}</b>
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

      {info&&<ProjectLedger key={projectId} projectId={projectId}/>}

      </WorkspaceDialog>
      <TaskFormModal
        open={taskModal.open}
        editing={taskModal.editing}
        defaults={taskModal.defaults}
        parentCandidates={tasks}
        onClose={closeTaskModal}
        afterClose={() => setFormClosed(true)}
        onSaved={task => {
          setFormClosed(false);
          setSavedId(task.id);
          closeTaskModal();
        }}
      />
      <MilestoneFormModal open={msModal.open} projectId={projectId} editing={msModal.editing} onClose={closeMsModal} />
      <ProjectFormModal open={projModalOpen} editing={project} onClose={() => setProjModalOpen(false)} onSaved={() => setProjModalOpen(false)} />
    </div>
  );
}

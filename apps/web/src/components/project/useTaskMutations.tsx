import {writeLocal} from "../../lib/local";
import {toast} from "sonner";
import { useFeedback } from "@/components/ui/overlays";
import { FormInstance } from "@/components/ui/form";
import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api";
import type { Task, TaskStage } from "../../lib/types";

/** 任务增删改后要一起刷新的查询（任务列表、今日概览、项目进度、里程碑进度） */
export const TASK_INVALIDATE_KEYS = ["tasks", "task-tags", "tasks-calendar", "overview", "projects", "project-detail", "project-tasks", "entity-links"];

export function invalidateTaskQueries(qc: ReturnType<typeof useQueryClient>) {
  return Promise.all(TASK_INVALIDATE_KEYS.map(key => qc.invalidateQueries({ queryKey: [key] })));
}

/**
 * 表单实例跨次打开会复用，上次的值留在 store 里。
 * 每次打开时按当前对象重填一遍（配合 +）。
 */
export function useSyncFormOnOpen<T extends object>(open: boolean, form: FormInstance<T>, values: T, syncKey?: string | number) {
  useEffect(() => {
    if (open) form.setFieldsValue(values);
    // 只在打开的那一刻同步；values 随 props 变化时表单正开着，不该覆盖用户输入
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, syncKey]);
}

/**
 * 任务的任务级操作（完成 / 阶段 / 删除 / 加子任务）。
 * 收集箱、项目工作区、看板共用，成功后统一刷新相关查询。
 */
export function offerReopen(qc:ReturnType<typeof useQueryClient>,id:number,undoVersion?:string) {
  if(!undoVersion)return;
  toast("任务已完成",{duration:8000,action:{label:"撤销",onClick:async()=>{
    try{
      await api.post("/tasks/bulk-update",{ids:[id],done:false,undoVersion});
      await invalidateTaskQueries(qc);
    } catch(e){toast.error((e as Error).message)}
  }}})
}
export function useTaskMutations(onError?: (e: Error) => void) {
  const { message, modal } = useFeedback();
  const qc = useQueryClient();
  const refresh = () => invalidateTaskQueries(qc);
  const fail = (e: Error) => {
    void message.error(e.message);
    onError?.(e);
  };

  const toggle = useMutation({
    mutationFn: ({ task, keepCompletedParentIds }: {task: Task; keepCompletedParentIds?: number[]}) =>
      api.post<{ reopened?: number; undoVersion?: string }>("/tasks/bulk-update", { ids: [task.id], done: !task.doneAt, keepCompletedParentIds }),
    onSuccess: (result,{task}) => {
      offerReopen(qc,task.id,result.undoVersion);
      if (result.reopened) void message.info("上级任务已同步重开");
      return refresh();
    },
    onError: fail,
  });
  const confirmReopen = async (id: number, apply: (keepCompletedParentIds?: number[]) => Promise<unknown>) => {
    try {
      const parents = await api.get<{id:number;title:string}[]>(`/tasks/${id}/reopen-impact`);
      if (!parents.length) {
        await apply();
        return;
      }
      let keep = false;
      modal.confirm({
        title: "重新打开子任务？",
        content: <>
          <p>默认同时重新打开以下父任务。</p>
          <ul>{parents.map(parent => <li key={parent.id}>{parent.title}</li>)}</ul>
          <label><input type="checkbox" onChange={event => { keep = event.target.checked; }} /> 保留父任务已完成，并标记例外</label>
        </>,
        okText: "重新打开",
        onOk: () => apply(keep ? parents.map(parent => parent.id) : undefined),
      });
    } catch (error) {
      fail(error as Error);
    }
  };
  const toggleTask = (task: Task, onSuccess?: () => void) => {
    if (task.doneAt) {
      void confirmReopen(task.id, keepCompletedParentIds => toggle.mutateAsync({task, keepCompletedParentIds}, {onSuccess}));
    } else toggle.mutate({task}, {onSuccess});
  };
  const setStage = useMutation({
    mutationFn: ({ task, stage }: { task: Task; stage: TaskStage }) => api.patch<Task>(`/tasks/${task.id}`, { stage, expectedUpdatedAt: task.updatedAt }),
    onSuccess: (saved, {task,stage}) => {
      if(saved.updatedAt && (task.stage??"todo")!==stage) toast("任务状态已更新", {duration:8000,action:{label:"撤销",onClick:async()=>{
        try{
          await api.patch("/tasks/"+task.id,{stage:task.stage??"todo",expectedUpdatedAt:saved.updatedAt})
          await refresh()
        }catch(error){fail(error as Error)}
      }}})
      return refresh()
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: ({ id, parent, expected }: { id: number; parent: string; expected: string }) =>
      api.del(`/tasks/${id}?` + new URLSearchParams({ parent, expected })),
    onSuccess: () => {
      refresh();
      void message.success("已删除");
    },
    onError: fail,
  });
  const reviewRemoval = useMutation({
    mutationFn: ({ id }: { id: number; onRemoved?: () => void }) =>
      api.get<{
        title: string; expected: string; defaultParent: number | null;
        children: { id: number; title: string }[]; options: { id: number; title: string }[];
      }>(`/tasks/${id}/removal-impact`),
    onSuccess: ({ title, expected, defaultParent, children, options }, { id, onRemoved }) => {
      let parent = defaultParent === null ? "root" : String(defaultParent);
      modal.confirm({
        title: "删除「" + title + "」？",
        content: children.length ? <>
          <label>子任务去向
            <select defaultValue={parent} onChange={event => { parent = event.target.value; }}>
              <option value="root">成为同项目的顶层任务</option>
              {options.map(task => <option key={task.id} value={task.id}>
                {task.id === defaultParent ? "上移一级 · " : "改挂 · "}{task.title}
              </option>)}
            </select>
          </label>
          <ul className="max-h-40 overflow-auto">{children.map(task => <li key={task.id}>{task.title}</li>)}</ul>
          <p>子任务原有项目和里程碑保留。</p>
        </> : undefined,
        okText: "删除",
        autoFocusButton: "cancel",
        okButtonProps: { danger: true },
        onOk: async () => {
          await remove.mutateAsync({ id, expected, parent });
          onRemoved?.();
        },
      });
    },
    onError: fail,
  });
  const addSubtask = useMutation({
    /** 子任务的项目 / 里程碑由后端从父任务继承 */
    mutationFn: ({ parentId, title }: { parentId: number; title: string }) =>
      api.post<Task>("/tasks", { title, parentId }),
    onSuccess: refresh,
    onError: fail,
  });

  return { toggle, toggleTask, confirmReopen, setStage, reviewRemoval, addSubtask, refresh };
}

/** 记住某个选择的偏好（看板 / 列表视图），存不进去就退回默认值 */
export function usePersistedState<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw == null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  const set = (v: T) => {
    setValue(v);
    if(key==="lifeos.planning.estimates"||key.startsWith("lifeos.priorities."))return writeLocal(key.slice(7),v);
    try {
      localStorage.setItem(key, JSON.stringify(v));
    } catch {
      // 隐私模式下写不进去，忽略
    }
  };
  return [value, set];
}

import { useEffect, useState } from "react";
import type { FormInstance } from "antd";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { App } from "antd";
import { api } from "../../lib/api";
import type { Task, TaskSettleResult, TaskStage } from "../../lib/types";

/** 任务增删改后要一起刷新的查询（任务列表、今日概览、项目进度、里程碑进度） */
export const TASK_INVALIDATE_KEYS = ["tasks", "tasks-calendar", "overview", "projects", "project-detail", "project-tasks"];

export function invalidateTaskQueries(qc: ReturnType<typeof useQueryClient>) {
  for (const key of TASK_INVALIDATE_KEYS) void qc.invalidateQueries({ queryKey: [key] });
}

/**
 * 表单实例跨次打开会复用，上次的值留在 store 里。
 * 每次打开时按当前对象重填一遍（配合 destroyOnHidden + preserve={false}）。
 */
export function useSyncFormOnOpen<T>(open: boolean, form: FormInstance<T>, values: T, syncKey?: string | number) {
  useEffect(() => {
    if (open) form.setFieldsValue(values as Parameters<FormInstance["setFieldsValue"]>[0]);
    // 只在打开的那一刻同步；values 随 props 变化时表单正开着，不该覆盖用户输入
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, syncKey]);
}

/**
 * 任务的任务级操作（完成 / 阶段 / 删除 / 加子任务）。
 * 收集箱、项目工作区、看板共用，成功后统一刷新相关查询。
 */
export function useTaskMutations(onError?: (e: Error) => void) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const refresh = () => invalidateTaskQueries(qc);
  const fail = (e: Error) => {
    void message.error(e.message);
    onError?.(e);
  };

  const announceSettle = (res: TaskSettleResult) => {
    if (!res.recurring) return;
    const what = res.status === "skipped" ? "已跳过本次" : "已完成本次";
    if (res.ended) void message.success(`${what}，循环已结束`);
    else if (res.nextDueDay) void message.success(`${what}，下次 ${res.nextDueDay.slice(5)}`);
  };
  const onSettle = (res: TaskSettleResult) => {
    refresh();
    announceSettle(res);
  };

  const toggle = useMutation({
    mutationFn: (id: number) => api.post<TaskSettleResult>(`/tasks/${id}/toggle`),
    onSuccess: onSettle,
    onError: fail,
  });
  const skip = useMutation({
    mutationFn: (id: number) => api.post<TaskSettleResult>(`/tasks/${id}/skip`),
    onSuccess: onSettle,
    onError: fail,
  });
  const setStage = useMutation({
    mutationFn: ({ id, stage }: { id: number; stage: TaskStage }) => api.patch<Task>(`/tasks/${id}`, { stage }),
    onSuccess: refresh,
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/tasks/${id}`),
    onSuccess: () => {
      refresh();
      void message.success("已删除");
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

  return { toggle, skip, setStage, remove, addSubtask, refresh };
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
    try {
      localStorage.setItem(key, JSON.stringify(v));
    } catch {
      // 隐私模式下写不进去，忽略
    }
  };
  return [value, set];
}

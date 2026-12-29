import { useFeedback, WorkspaceDialog } from "@/components/ui/overlays";
import { TextInput } from "@/components/ui/fields";
import { Combobox } from "@/components/ui/combobox";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { localDay } from "@lifeos/shared";
import { api } from "../../lib/api";
import type { Milestone, Task } from "../../lib/types";
import { invalidateTaskQueries } from "./useTaskMutations";

export type Dates = { startDay: string; dueDay: string };
export type Change = { id: number; dates?: { startDay: string | null; dueDay: string } | null; expectedUpdatedAt?: string };
export type Plan = { changes: Change[]; milestoneId?: number | null };
type ScheduleResult = { updated: number; versions: { id: number; updatedAt: string }[] };
export function datesOf(t: Task): Dates | undefined {
  return t.dueDay ? { startDay: t.startDay || t.dueDay, dueDay: t.dueDay } : undefined;
}

export function useSchedule(projectId: number, saved?: () => void) {
  const qc = useQueryClient();
  const { message } = useFeedback();
  return useMutation({
    mutationFn: (plan: Plan) => api.post<ScheduleResult>(`/projects/${projectId}/timeline`, plan),
    onSuccess: async (_, plan) => {
      await invalidateTaskQueries(qc);
      saved?.();
      void message.success(`已更新 ${plan.changes.length} 项计划`,{id:"timeline-save",duration:1000});
    },
    onError: (e: Error) => void message.error(e.message),
  });
}

type Props = { projectId: number; tasks: Task[]; close: () => void };

export function ScheduleDialog({ projectId, tasks, milestones, ids, cycleNames, close }: Props & {
  milestones: Milestone[]; ids: number[]; cycleNames: ReadonlyMap<number, string>;
}) {
  const first = tasks.find(t => t.id === ids[0]);
  const [mode, setMode] = useState<"keep" | "set" | "clear">("keep");
  const [startDay, start] = useState(first?.startDay || first?.dueDay || localDay());
  const [dueDay, end] = useState(first?.dueDay || localDay());
  const [ms, setMs] = useState<number>();
  const save = useSchedule(projectId, close);
  const parent = new Map(tasks.map(t => [t.id, t.parentId]));
  const root = (id: number) => {
    while (parent.get(id)) id = parent.get(id)!;
    return id;
  };
  const roots = new Set(ids.map(root));
  const family = tasks.filter(t => roots.has(root(t.id)));
  const selectedIds = new Set(ids);
  const additional = family.filter(t => !selectedIds.has(t.id) && t.milestoneId !== (ms || null));
  const valid = mode === "keep" ? ms !== undefined : mode === "clear" || (startDay && dueDay && startDay <= dueDay);
  return <WorkspaceDialog open title={ids.length === 1 ? first?.title : `批量排期 · ${ids.length} 项`} onCancel={close}
    confirmLoading={save.isPending} okText="保存" cancelText="取消" okButtonProps={{ disabled: !valid || ids.length > 200 }}
    onOk={() => save.mutate({
      changes: family.filter(t => selectedIds.has(t.id)).map(t => ({
        id: t.id, expectedUpdatedAt: t.updatedAt,
        dates: mode === "keep" ? undefined : mode === "clear" ? null : { startDay, dueDay },
      })),
      milestoneId: ms === 0 ? null : ms,
    })}>
    <div className="cycle-form">
      <Combobox aria-label="排期方式" value={mode} onChange={setMode} options={[
        { value:"keep", label:"保留原排期" }, {value:"set", label:"设置起止日期"}, {value:"clear", label:"取消排期并清除时间段"},
      ]} />
      {mode !== "clear" && <div className="tl-dates">
        <label>开始日期<TextInput type="date" value={startDay} onChange={e => {
          setMode("set"); start(e.target.value); if (e.target.value > dueDay) end(e.target.value);
        }} /></label>
        <label>截止日期<TextInput type="date" min={startDay} value={dueDay} onChange={e => { setMode("set"); end(e.target.value); }} /></label>
      </div>}
      {mode === "set" && ids.length > 1 && <small>所选任务将使用相同起止日期。</small>}
      <Combobox aria-label="设置里程碑" allowClear value={ms} placeholder="保留当前里程碑" onChange={setMs}
        options={[{value:0,label:"移出里程碑"}, ...milestones.map(m => ({value:m.id,label:m.title}))]} />
      {ms !== undefined && additional.length > 0 && <div>
        <p>还有 {additional.length} 个未选任务会一同更换里程碑。可取消后调整任务层级。</p>
        <ul className="max-h-48 overflow-auto">
          {additional.map(t => <li key={t.id}>
            {t.title} · {cycleNames.get(t.cycleId ?? 0) ?? "待办池"} · {t.milestone?.title ?? "无里程碑"}
          </li>)}
        </ul>
      </div>}
      {ids.length > 200 && <small>一次最多选择 200 项。</small>}
    </div>
  </WorkspaceDialog>;
}

export function DependencyDialog({ projectId, tasks, task, close }: Props & { task: Task }) {
  const [before, setBefore] = useState(task.predecessorIds ?? []);
  const [after, setAfter] = useState(tasks.filter(t => t.predecessorIds?.includes(task.id)).map(t => t.id));
  const qc = useQueryClient();
  const { message } = useFeedback();
  const save = useMutation({
    mutationFn: () => api.post(`/projects/${projectId}/timeline/links`, { taskId: task.id, predecessors: before, successors: after }),
    onSuccess: async () => { await invalidateTaskQueries(qc); close(); },
    onError: (e: Error) => void message.error(e.message),
  });
  const options = tasks.filter(t => t.id !== task.id).map(t => ({ value:t.id, label:`#${t.id} ${t.title}` }));
  return <WorkspaceDialog open title={"任务关联 · " + task.title} onCancel={close} onOk={() => save.mutate()}
    confirmLoading={save.isPending} okText="保存关联" cancelText="取消">
    <div className="cycle-form">
      <b>前置任务 · 先完成这些任务</b>
      <Combobox aria-label="前置任务" multiple placeholder="选择前置任务" value={before} onChange={setBefore} options={options} />
      <b>后置任务 · 当前任务完成后再开始</b>
      <Combobox aria-label="后置任务" multiple placeholder="选择后置任务" value={after} onChange={setAfter} options={options} />
      <small>时间线会标记日期冲突，不会自动移动关联任务。父子层级可在编辑任务中调整。</small>
    </div>
  </WorkspaceDialog>;
}

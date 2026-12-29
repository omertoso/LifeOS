import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useFeedback, WorkspaceDialog } from "@/components/ui/overlays";
import { Checkbox } from "@/components/ui/fields";
import { Combobox } from "@/components/ui/combobox";
import { api } from "../../lib/api";
import type { Project, ProjectTransferImpact, Task } from "../../lib/types";
import { Button, Loading } from "../ui";
import { QueryError } from "../ui/query-error";
import { invalidateTaskQueries } from "./useTaskMutations";

type UnassignedPage = { items: Task[]; total: number; page: number; pageSize: number };
const path = "/tasks?projectId=none&view=open&roots=1&page=";
function useUnassignedTasks(page: number) {
  return useQuery({
    queryKey: ["tasks", "unassigned-roots", page],
    queryFn: () => api.get<UnassignedPage>(path + page),
  });
}

export function UnassignedTasks({ projects, close }: { projects: Project[]; close: () => void }) {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Task[]>([]);
  const [projectId, setProjectId] = useState<number>();
  const [preview, setPreview] = useState<ProjectTransferImpact>();
  const result = useUnassignedTasks(page);
  const { message } = useFeedback();
  const qc = useQueryClient();
  const input = { ids: selected.map(task => task.id), projectId, unassignedOnly: true };
  const check = useMutation({
    mutationFn: () => api.post<ProjectTransferImpact>("/tasks/project-transfer/preview", input),
    onSuccess: setPreview,
    onError: error => void message.error(error.message),
  });
  const move = useMutation({
    mutationFn: () => api.post<{moved: number}>("/tasks/project-transfer", { ...input, expected: preview!.expected }),
    onSuccess: async ({moved}) => {
      await invalidateTaskQueries(qc);
      void message.success(`已将 ${moved} 项任务归入项目`);
      close();
    },
    onError: error => {
      setPreview(undefined);
      void message.error(error.message);
    },
  });
  const current = result.data;
  return <WorkspaceDialog open title="未归项目的任务" onCancel={close}
    confirmLoading={check.isPending || move.isPending}
    okText={preview ? "确认分配" : "核对分配"}
    okButtonProps={{disabled: !projectId || !selected.length}}
    onOk={() => preview ? move.mutate() : check.mutate()}>
    {preview ? <>
      <p>将分配 {preview.affected} 项任务（含子任务），原日期与备注保留。</p>
      <p>{preview.innerLinks} 条依赖随任务保留。</p>
      {!!preview.broken.length && <ul className="max-h-40 overflow-auto">
        {preview.broken.map(({before, after}) => <li key={`${before.id}-${after.id}`}>
          解除 · {before.title} → {after.title}
        </li>)}
      </ul>}
      <Button size="sm" onClick={() => setPreview(undefined)}>返回选择</Button>
    </> : <>
      <Combobox aria-label="分配到项目" placeholder="分配到项目" value={projectId} onChange={setProjectId}
        options={projects.filter(p => p.status === "active" || p.status === "idea").map(p => ({ value: p.id, label: p.name }))} />
      <p>已选 {selected.length} / 200。选择上级任务时会一起归入其子任务。</p>
      {result.isError ? <QueryError retry={result.refetch} /> : !current ? <Loading /> : <>
        <div className="max-h-64 overflow-auto">
          {!current.items.length && <p>暂无待分配任务。</p>}
          {current.items.map(task => <Checkbox key={task.id} checked={selected.some(item => item.id === task.id)}
            onChange={event => {
              if (event.target.checked && selected.length >= 200) { void message.warning("一次最多选择 200 项任务"); return; }
              setSelected(event.target.checked ? [...selected, task] : selected.filter(item => item.id !== task.id));
            }}>{task.title}{task.dueDay && <> · {task.dueDay}</>}</Checkbox>)}
        </div>
        {current.total > current.pageSize && <div className="desk-tools">
          <Button size="sm" disabled={current.page === 1} onClick={() => setPage(current.page - 1)}>上一页</Button>
          <span>第 {current.page} 页</span>
          <Button size="sm" disabled={current.page * current.pageSize >= current.total} onClick={() => setPage(current.page + 1)}>下一页</Button>
        </div>}
      </>}
    </>}
  </WorkspaceDialog>;
}

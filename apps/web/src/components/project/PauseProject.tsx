import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { WorkspaceDialog } from "@/components/ui/overlays";
import { Checkbox } from "@/components/ui/fields";
import { api } from "../../lib/api";
import { Loading } from "../ui";
import { QueryError } from "../ui/query-error";

export function PauseProject({ projectId, pending, accept, cancel }: {
  projectId: number;
  pending: boolean;
  accept: (ids: number[]) => void;
  cancel: () => void;
}) {
  const [selected, setSelected] = useState<number[]>([]);
  const result = useQuery({
    queryKey: ["tasks", "pause-options", projectId],
    queryFn: () => api.get<{ id: number; title: string; dueDay: string }[]>(`/projects/${projectId}/pause-options`),
  });
  return <WorkspaceDialog open title="暂停项目" onCancel={cancel} okText="确认暂停"
    confirmLoading={pending} okButtonProps={{disabled: !result.isSuccess}} onOk={() => accept(selected)}>
    <p>暂停后，项目待办会移出今日。勾选有硬截止日的任务，可在到期时继续显示。</p>
    {!result.isSuccess ? result.isError ? <QueryError retry={result.refetch} /> : <Loading /> :
      result.data.length ? <div className="max-h-64 overflow-auto">
        {result.data.map(task => <Checkbox key={task.id} checked={selected.includes(task.id)}
          disabled={!selected.includes(task.id) && selected.length >= 200}
          onChange={event => setSelected(event.target.checked ? [...selected, task.id] : selected.filter(id => id !== task.id))}>
          {task.title} · {task.dueDay}
        </Checkbox>)}
      </div> : <p>暂无带截止日的未完成任务。</p>}
  </WorkspaceDialog>;
}

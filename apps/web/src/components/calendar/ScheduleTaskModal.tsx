import { useFeedback, WorkspaceDialog } from "@/components/ui/overlays";
import { Combobox } from "@/components/ui/combobox";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { allDay, timeLabel } from "../../lib/calendar";
import { prettyDay } from "../../lib/format";
import type { Task, TimeSlot } from "../../lib/types";
import { invalidateTaskQueries } from "../project/useTaskMutations";
import { TimeField } from "./TimeField";

export function ScheduleTaskModal({ day, initialSlot, onClose }: {
  day: string;
  initialSlot?: TimeSlot;
  onClose: () => void;
}) {
  const [slot, setSlot] = useState<TimeSlot | null>(initialSlot ?? null);
  const [id, setId] = useState<number>();
  const { message } = useFeedback();
  const qc = useQueryClient();
  const tasks = useQuery({
    queryKey: ["tasks", "open", undefined, undefined, "default"],
    queryFn: () => api.get<Task[]>("/tasks?view=open"),
  });
  const save = useMutation({
    mutationFn: (taskId: number) => api.patch("/tasks/" + taskId, { dueDay: day, ...(slot ?? allDay) }),
    onSuccess: () => {
      void invalidateTaskQueries(qc);
      void message.success("已更新待办时间");
      onClose();
    },
    onError: (err: Error) => void message.error(err.message),
  });
  const options = [...(tasks.data ?? [])].sort((a, b) => Number(!!a.dueDay) - Number(!!b.dueDay))
    .map(t => ({ value: t.id, label: [t.title, t.project?.name, t.dueDay ?? "未排期", timeLabel(t)].filter(Boolean).join(" · ") }));
  return (
    <WorkspaceDialog open title={"安排已有待办 · " + prettyDay(day)} onCancel={onClose}
      okText="确定安排" cancelText="取消" okButtonProps={{ disabled: !id }} confirmLoading={save.isPending}
      onOk={() => id && save.mutate(id)}>
      <Combobox showSearch autoFocus style={{ width: "100%", marginBottom: 16 }}
        aria-label="选择已有待办" placeholder="搜索待办或项目" options={options}
        loading={tasks.isLoading} notFoundContent={tasks.isError ? "读取任务失败" : "没有匹配的待办"}
        value={id} onChange={setId} />
      <TimeField value={slot} onChange={setSlot} />
      <p className="cal-help">将更新这条待办的截止日和时间段，保留原有项目、里程碑和上级任务。</p>
    </WorkspaceDialog>
  );
}

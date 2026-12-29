import { useFeedback, WorkspaceDialog, ConfirmAction } from "@/components/ui/overlays";
import { DateField, TextInput, NumberInput } from "@/components/ui/fields";
import { Combobox } from "@/components/ui/combobox";
import { useWorkspaceForm, useFieldValue, WorkspaceForm, FormField } from "@/components/ui/form";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LucideTrash2, LucidePause, LucideCirclePlay } from "lucide-react";
import dayjs, { type Dayjs } from "dayjs";
import { api } from "../../lib/api";
import type { TaskRecurrence } from "../../lib/types";
import { Button, EmptyState, Panel, Row } from "../ui";
import { MilestoneField, ProjectField } from "../project/TaskFormModal";

interface Values {
  title: string;
  cadence: TaskRecurrence["cadence"];
  catchUp: TaskRecurrence["catchUp"];
  interval: number;
  nextDay: Dayjs;
  priority: "low" | "normal" | "high";
  tag?: string;
  projectId?: number | null;
  milestoneId?: number | null;
}

const CADENCE: Record<TaskRecurrence["cadence"], string> = { daily: "天", weekly: "周", monthly: "月" };
const catchUpOptions: { value: TaskRecurrence["catchUp"]; label: string }[] = [
  { value: "all", label: "补齐所有漏期" },
  { value: "latest", label: "只补最近一期" },
  { value: "skip", label: "跳过过去漏期" },
];

export function TaskRecurrenceManager() {
  const { message } = useFeedback();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const form = useWorkspaceForm<Values>();
  const projectId = useFieldValue("projectId", form);
  const rows = useQuery({ queryKey: ["task-recurrences"], queryFn: () => api.get<TaskRecurrence[]>("/task-recurrences") });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["task-recurrences"] });
    void qc.invalidateQueries({ queryKey: ["tasks"] });
    void qc.invalidateQueries({ queryKey: ["tasks-calendar"] });
  };
  const create = useMutation({
    mutationFn: (values: Values) => api.post("/task-recurrences", {
      ...values,
      nextDay: values.nextDay.format("YYYY-MM-DD"),
      tag: values.tag?.trim() || null,
      projectId: values.projectId ?? null,
      milestoneId: values.milestoneId ?? null,
    }),
    onSuccess: () => {
      refresh();
      setOpen(false);
      void message.success("重复任务已创建；到期后会自动生成普通任务");
    },
    onError: (error: Error) => void message.error(error.message),
  });
  const toggle = useMutation({
    mutationFn: (rule: TaskRecurrence) => api.patch(`/task-recurrences/${rule.id}`, { active: !rule.active }),
    onSuccess: refresh,
    onError: (error: Error) => void message.error(error.message),
  });
  const updateCatchUp = useMutation({
    mutationFn: ({ id, catchUp }: { id: number; catchUp: TaskRecurrence["catchUp"] }) =>
      api.patch(`/task-recurrences/${id}`, { catchUp }),
    onSuccess: refresh,
    onError: (error: Error) => void message.error(error.message),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/task-recurrences/${id}`),
    onSuccess: () => { refresh(); void message.success("重复规则已删除，已生成的任务保留"); },
    onError: (error: Error) => void message.error(error.message),
  });

  const openCreate = () => {
    form.setFieldsValue({
      title: "",
      cadence: "weekly",
      catchUp: "all",
      interval: 1,
      nextDay: dayjs(),
      priority: "normal",
      projectId: null,
      milestoneId: null,
    });
    setOpen(true);
  };

  return (
    <>
      <Panel
        no="02"
        title="重复任务"
        count={rows.isLoading ? undefined : `${rows.data?.length ?? 0} 条规则`}
        className="mt-3"
        extra={<Button size="sm" variant="primary" onClick={openCreate}>新建规则</Button>}
      >
        {(rows.data ?? []).length === 0 ? (
          <EmptyState code="NO REPEATS">还没有重复规则；日报、周计划或每月缴费可以从这里设置</EmptyState>
        ) : (
          <div>
            {(rows.data ?? []).map((rule) => (
              <Row
                key={rule.id}
                title={rule.title}
                sub={`${rule.active ? "下次" : "已暂停"} ${rule.nextDay} · 每 ${rule.interval}${CADENCE[rule.cadence]}${rule.project ? ` · ${rule.project.name}` : ""}${rule.milestone ? ` / ${rule.milestone.title}` : ""}`}
                right={
                  <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <Combobox aria-label={rule.title + " 的漏期处理"} options={catchUpOptions}
                      disabled={updateCatchUp.isPending} value={rule.catchUp ?? "all"}
                      onChange={(catchUp: TaskRecurrence["catchUp"]) => updateCatchUp.mutate({id: rule.id, catchUp})} />
                    <Button
                      variant="icon"
                      ariaLabel={rule.active ? "暂停重复规则" : "恢复重复规则"}
                      title={rule.active ? "暂停" : "恢复"}
                      icon={rule.active ? <LucidePause /> : <LucideCirclePlay />}
                      onClick={() => toggle.mutate(rule)}
                    />
                    <ConfirmAction
                      title="删除重复规则？"
                      description="已经生成的任务会保留。"
                      okText="删除"
                      cancelText="取消"
                      okButtonProps={{ danger: true }}
                      onConfirm={() => remove.mutate(rule.id)}
                    >
                      <Button variant="icon" ariaLabel="删除重复规则" className="is-danger" icon={<LucideTrash2 />} />
                    </ConfirmAction>
                  </div>
                }
              />
            ))}
          </div>
        )}
      </Panel>

      <WorkspaceDialog
        title="新建重复任务"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => void form.validateFields().then((values) => create.mutate(values)).catch(() => undefined)}
        okText="创建规则"
        cancelText="取消"
        confirmLoading={create.isPending}
      >
        <WorkspaceForm
          form={form}
          onValuesChange={(changed) => {
            if ("projectId" in changed) form.setFieldsValue({ milestoneId: null });
          }}
        >
          <FormField name="title" label="任务内容" rules={[{ required: true, whitespace: true, message: "任务内容不能为空" }]}>
            <TextInput maxLength={200} placeholder="例如：每周复盘" />
          </FormField>
          <div className="grid grid-cols-2 gap-x-3">
            <FormField name="cadence" label="频率">
              <Combobox options={[{ value: "daily", label: "按天" }, { value: "weekly", label: "按周" }, { value: "monthly", label: "按月" }]} />
            </FormField>
            <FormField name="interval" label="每隔" rules={[{ required: true }]}>
              <NumberInput min={1} max={365} style={{ width: "100%" }} />
            </FormField>
          </div>
          <FormField name="catchUp" label="错过生成日后" extra="跳过过去漏期时，如果今天正好到期，仍会生成今天的任务。">
            <Combobox options={catchUpOptions} />
          </FormField>
          <div className="grid grid-cols-2 gap-x-3">
            <FormField name="nextDay" label="首次生成日" rules={[{ required: true, message: "请选择首次生成日" }]}>
              <DateField style={{ width: "100%" }} allowClear={false} />
            </FormField>
            <FormField name="priority" label="优先级">
              <Combobox options={[{ value: "low", label: "低" }, { value: "normal", label: "普通" }, { value: "high", label: "高" }]} />
            </FormField>
          </div>
          <div className="grid grid-cols-2 gap-x-3">
            <FormField name="projectId" label="所属项目"><ProjectField /></FormField>
            <FormField name="milestoneId" label="里程碑"><MilestoneField projectId={projectId ?? null} /></FormField>
          </div>
          <FormField name="tag" label="标签"><TextInput maxLength={20} placeholder="可选" /></FormField>
        </WorkspaceForm>
      </WorkspaceDialog>
    </>
  );
}

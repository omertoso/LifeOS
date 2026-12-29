import { QueryError } from "../components/ui/query-error";
import { useFeedback, WorkspaceDialog, ConfirmAction } from "@/components/ui/overlays";
import { TextInput, Textarea, NumberInput } from "@/components/ui/fields";
import { Combobox } from "@/components/ui/combobox";
import { useWorkspaceForm, WorkspaceForm, FormField } from "@/components/ui/form";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LucideTrash2, LucidePencil, LucidePhone } from "lucide-react";
import { api } from "../lib/api";
import type { Lead, LeadStatus, Project } from "../lib/types";
import { Button, Chip, EmptyState, Loading, Panel, Row } from "../components/ui";
import { useStagger } from "../components/motion/Reveal";
import { PageHead } from "../components/layout/PageHead";

const STATUS_META: Record<LeadStatus, { label: string; tone: "yellow" | "green" | "default" }> = {
  open: { label: "跟进中", tone: "yellow" },
  won: { label: "已成交", tone: "green" },
  lost: { label: "已关闭", tone: "default" },
};

interface LeadFormValues {
  name: string;
  source?: string;
  projectId?: number;
  lastTouchDay?: string;
  nextAction?: string;
  amount?: number;
  status: LeadStatus;
  note?: string;
}

export function LeadsPage() {
  const { message } = useFeedback();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<"all" | LeadStatus>("all");
  const [editing, setEditing] = useState<Lead | null>(null);
  const [creating, setCreating] = useState(false);
  const form = useWorkspaceForm<LeadFormValues>();
  const list = useStagger<HTMLDivElement>();

  const leads = useQuery({ queryKey: ["leads"], queryFn: () => api.get<Lead[]>("/leads") });
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<Project[]>("/projects") });

  const invalidate = () => void qc.invalidateQueries({ queryKey: ["leads"] });

  const create = useMutation({
    mutationFn: (body: LeadFormValues) => api.post("/leads", body),
    onSuccess: () => {
      invalidate();
      setCreating(false);
      void message.success("线索已记录");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: number; body: Partial<LeadFormValues> }) => api.patch(`/leads/${id}`, body),
    onSuccess: () => {
      invalidate();
      setEditing(null);
      void message.success("已保存");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const touch = useMutation({
    mutationFn: (id: number) => api.post<{ day: string }>(`/leads/${id}/touch`),
    onSuccess: (r) => {
      invalidate();
      void message.success(`已记一次跟进（${r.day}）`);
    },
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/leads/${id}`),
    onSuccess: () => {
      invalidate();
      void message.success("已删除");
    },
  });

  const openEditor = (l: Lead | null) => {
    if (l) {
      setEditing(l);
      form.setFieldsValue({
        name: l.name,
        source: l.source ?? undefined,
        projectId: l.projectId ?? undefined,
        lastTouchDay: l.lastTouchDay ?? undefined,
        nextAction: l.nextAction ?? undefined,
        amount: l.amountYuan ?? undefined,
        status: l.status,
        note: l.note ?? undefined,
      });
    } else {
      setCreating(true);
      form.setFieldsValue({
        name: "",
        source: undefined,
        projectId: undefined,
        lastTouchDay: undefined,
        nextAction: undefined,
        amount: undefined,
        status: "open",
        note: undefined,
      });
    }
  };

  const submit = async () => {
    const values = await form.validateFields().catch(() => null);
    if (!values) return;
    if (editing) update.mutate({ id: editing.id, body: values });
    else create.mutate(values);
  };

  const rows = (leads.data ?? []).filter((l) => filter === "all" || l.status === filter);
  const totalAmount = rows.reduce((s, l) => s + (l.amountYuan ?? 0), 0);

  return (
    <div>
      <PageHead
        title="线索跟进"
        actions={<Button variant="primary" onClick={() => openEditor(null)}>新增线索</Button>}
      />

      <div className="filter-bar">
        <div className="seg-ctl">
          <button type="button" className={filter === "all" ? "on" : undefined} onClick={() => setFilter("all")}>
            全部
          </button>
          {(Object.keys(STATUS_META) as LeadStatus[]).map((s) => (
            <button key={s} type="button" className={filter === s ? "on" : undefined} onClick={() => setFilter(s)}>
              {STATUS_META[s].label}
            </button>
          ))}
        </div>
        <span className="mono" style={{ marginLeft: "auto", fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
          {rows.length} 条 · 合计 ¥{totalAmount.toLocaleString("zh-CN")}
        </span>
      </div>

      <Panel no="01" title="线索" count={`${rows.length} 条`}>
        {leads.isError && !leads.data ? <QueryError retry={() => leads.refetch()} /> : leads.isLoading ? (
          <Loading label="LOADING LEADS" />
        ) : rows.length === 0 ? (
          <EmptyState code="NO LEADS">还没有线索</EmptyState>
        ) : (
          <div ref={list.ref} className={list.className}>
            {rows.map((l) => {
              const meta = STATUS_META[l.status];
              return (
                <Row
                  key={l.id}
                  title={l.name}
                  sub={[
                    l.source ? `来自 ${l.source}` : null,
                    l.projectName ? `项目 ${l.projectName}` : null,
                    l.lastTouchDay ? `最近跟进 ${l.lastTouchDay}` : "还没跟进过",
                    l.nextAction ? `下次：${l.nextAction}` : null,
                    l.note,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  right={
                    <span className="row-fields">
                      {l.amountYuan != null && (
                        <span className="mono" style={{ fontSize: "var(--fs-md)", color: "var(--text)" }}>
                          ¥{l.amountYuan.toLocaleString("zh-CN")}
                        </span>
                      )}
                      <Chip tone={meta.tone === "default" ? "default" : meta.tone}>{meta.label}</Chip>
                      <Button
                        variant="ghost"
                        onClick={() => touch.mutate(l.id)}
                        icon={<LucidePhone style={{ fontSize: 11 }} />}
                      >
                        记跟进
                      </Button>
                      <Button variant="icon" ariaLabel="编辑" onClick={() => openEditor(l)} icon={<LucidePencil />} />
                      <ConfirmAction
                        title="删除这条线索？"
                        okText="删除"
                        cancelText="取消"
                        okButtonProps={{ danger: true }}
                        onConfirm={() => remove.mutate(l.id)}
                      >
                        <Button variant="icon" ariaLabel="删除" className="is-danger" icon={<LucideTrash2 />} />
                      </ConfirmAction>
                    </span>
                  }
                />
              );
            })}
          </div>
        )}
      </Panel>

      <WorkspaceDialog
        title={editing ? "编辑线索" : "新增线索"}
        open={creating || Boolean(editing)}
        onCancel={() => {
          setCreating(false);
          setEditing(null);
        }}
        onOk={() => void submit()}
        okText={editing ? "保存" : "创建"}
        cancelText="取消"
        confirmLoading={create.isPending || update.isPending}
      >
        <WorkspaceForm form={form}>
          <div className="grid grid-cols-2 gap-x-3">
            <FormField name="name" label="谁" rules={[{ required: true, message: "名称不能为空" }]}>
              <TextInput placeholder="客户 / 合作方" maxLength={120} />
            </FormField>
            <FormField name="source" label="来自哪里">
              <TextInput placeholder="朋友介绍 / 官网…" maxLength={120} />
            </FormField>
          </div>
          <div className="grid grid-cols-2 gap-x-3">
            <FormField name="projectId" label="关联项目（可选）">
              <Combobox
                allowClear
                placeholder="选一个项目"
                options={(projects.data ?? []).map((p) => ({ label: p.name, value: p.id }))}
              />
            </FormField>
            <FormField name="amount" label="涉及金额（元）">
              <NumberInput min={0} max={10000000} style={{ width: "100%" }} placeholder="可选" />
            </FormField>
          </div>
          <div className="grid grid-cols-2 gap-x-3">
            <FormField name="lastTouchDay" label="最近跟进">
              <TextInput placeholder="YYYY-MM-DD" maxLength={10} />
            </FormField>
            <FormField name="status" label="状态">
              <Combobox options={(Object.keys(STATUS_META) as LeadStatus[]).map((s) => ({ value: s, label: STATUS_META[s].label }))} />
            </FormField>
          </div>
          <FormField name="nextAction" label="下次动作">
            <TextInput placeholder="发方案 / 约见面…" maxLength={200} />
          </FormField>
          <FormField name="note" label="备注">
            <Textarea rows={2} maxLength={500} placeholder="可选" />
          </FormField>
        </WorkspaceForm>
      </WorkspaceDialog>
    </div>
  );
}

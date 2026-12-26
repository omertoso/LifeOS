import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App, DatePicker, Dropdown, Form, Input, InputNumber, Modal, Popconfirm } from "antd";
import { CheckOutlined, DeleteOutlined, EditOutlined, MoreOutlined, PauseOutlined, RollbackOutlined } from "@ant-design/icons";
import { GOAL_STATUSES, GOAL_STATUS_LABEL, type GoalStatus } from "@lifeos/shared";
import dayjs from "dayjs";
import { api } from "../lib/api";
import { deadlineLabel } from "../lib/format";
import type { Goal } from "../lib/types";
import { Button, Chip, EmptyState, SegBar, Segmented, SkeletonCards, segFilled } from "../components/ui";
import { useCardGrid } from "../components/motion/Reveal";
import { byDate, useDateSort } from "../components/DateSort";
import { PageHead } from "../components/layout/PageHead";
import { EntityLinks } from "../components/EntityLinks";
import { useSearchParams } from "react-router-dom";

interface GoalFormValues {
  title: string;
  why?: string;
  targetValue: number;
  unit?: string;
  deadline?: dayjs.Dayjs | null;
}

const STAGE_CHIP: Record<GoalStatus, { tone: "yellow" | "green" | "default"; label: string }> = {
  active: { tone: "yellow", label: GOAL_STATUS_LABEL.active },
  done: { tone: "green", label: GOAL_STATUS_LABEL.done },
  archived: { tone: "default", label: GOAL_STATUS_LABEL.archived },
};

export function GoalsPage() {
  const { message, modal } = App.useApp();
  const qc = useQueryClient();
  const sort = useDateSort("Goals");
  const [stageFilter, setStageFilter] = useState<"all" | GoalStatus>("all");
  const [editing, setEditing] = useState<Goal | null>(null);
  const [creating, setCreating] = useState(false);
  const [form] = Form.useForm<GoalFormValues>();
  const [bumpDraft, setBumpDraft] = useState<Record<number, number>>({});
  const [searchParams, setSearchParams] = useSearchParams();

  const goals = useQuery({ queryKey: ["goals"], queryFn: () => api.get<Goal[]>("/goals") });

  useEffect(() => {
    const focus = searchParams.get("focus");
    if (!focus || !goals.isSuccess) return;
    const id = Number(focus);
    if (goals.data?.some((goal) => goal.id === id)) {
      setStageFilter("all");
      requestAnimationFrame(() => document.getElementById(`goal-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
    }
    const next = new URLSearchParams(searchParams);
    next.delete("focus");
    setSearchParams(next, { replace: true });
  }, [goals.data, goals.isSuccess, searchParams, setSearchParams]);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["goals"] });
    void qc.invalidateQueries({ queryKey: ["overview"] });
  };

  const createGoal = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post("/goals", body),
    onSuccess: () => {
      invalidate();
      setCreating(false);
      void message.success("目标已立，慢慢靠近它");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const updateGoal = useMutation({
    mutationFn: ({ id, body }: { id: number; body: Record<string, unknown> }) => api.patch(`/goals/${id}`, body),
    onSuccess: () => {
      invalidate();
      setEditing(null);
      void message.success("已保存");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const bumpGoal = useMutation({
    mutationFn: ({ id, delta }: { id: number; delta: number }) => api.post<Goal>(`/goals/${id}/bump`, { delta }),
    onSuccess: (g: Goal) => {
      invalidate();
      setBumpDraft((d) => ({ ...d, [g.id]: 0 }));
      if (g.stage === "done") void message.success("目标达成！");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const removeGoal = useMutation({
    mutationFn: (id: number) => api.del(`/goals/${id}`),
    onSuccess: () => {
      invalidate();
      void message.success("已删除");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  /** 菜单里的删除也走确认，避免手滑 */
  const confirmRemove = (g: Goal) =>
    modal.confirm({
      title: `删除目标「${g.title}」？`,
      content: "进度记录会一并删除，无法恢复。",
      okText: "删除",
      cancelText: "取消",
      okButtonProps: { danger: true },
      onOk: () => removeGoal.mutateAsync(g.id).then(() => undefined),
    });

  const openEditor = (goal: Goal | null) => {
    if (goal) {
      setEditing(goal);
      form.setFieldsValue({
        title: goal.title,
        why: goal.why ?? undefined,
        targetValue: goal.targetValue,
        unit: goal.unit ?? undefined,
        deadline: goal.deadline ? dayjs(goal.deadline) : null,
      });
    } else {
      setCreating(true);
      form.setFieldsValue({ title: "", targetValue: 100, unit: undefined, deadline: null, why: undefined });
    }
  };

  const submitForm = async () => {
    const values = await form.validateFields();
    const body = {
      title: values.title,
      why: values.why || undefined,
      targetValue: values.targetValue,
      unit: values.unit || undefined,
      deadline: values.deadline ? (values.deadline as dayjs.Dayjs).format("YYYY-MM-DD") : undefined,
    };
    if (editing) updateGoal.mutate({ id: editing.id, body });
    else createGoal.mutate(body);
  };

  const visible = byDate(goals.data ?? [], sort.order).filter((g) => stageFilter === "all" || g.stage === stageFilter);
  const grid = useCardGrid(visible.map(item => item.id));

  return (
    <div>
      <PageHead
        eyebrow="GOALS"
        title="目标进度"
        desc="把大目标拆成小进度，一天天靠近"
        actions={
          <>
            <Segmented
              value={stageFilter}
              onChange={setStageFilter}
              options={[{ label: "全部", value: "all" }, ...GOAL_STATUSES.map(value => ({ value, label: GOAL_STATUS_LABEL[value] }))]}
            />
            {sort.control}
            <Button variant="primary" onClick={() => openEditor(null)}>新建目标</Button>
          </>
        }
      />

      {goals.isError && !goals.data ? (
        <div className="panel panel-body-pad" role="alert">目标读取失败 · {goals.error.message} <Button onClick={() => void goals.refetch()}>重试</Button></div>
      ) : goals.isLoading ? (
        <SkeletonCards count={6} />
      ) : visible.length === 0 ? (
        <div className="panel" style={{ marginTop: 14 }}>
          <EmptyState code="NO GOALS">还没有目标，立一个吧</EmptyState>
        </div>
      ) : (
        <div ref={grid.ref} className={`card-grid ${grid.className}`}>
          {visible.map((g) => {
            const percent = Math.min(100, Math.round((g.progressValue / g.targetValue) * 100));
            const deadline = deadlineLabel(g.deadline);
            const delta = bumpDraft[g.id] ?? 0;
            const chip = STAGE_CHIP[g.stage];
            return (
              <article className="card goal-card" key={g.id} id={`goal-${g.id}`}>
                <div className="card-head">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <h3 className="card-title">{g.title}</h3>
                      {g.stage !== "active" && <Chip tone={chip.tone === "default" ? "default" : chip.tone}>{chip.label}</Chip>}
                    </div>
                    {g.why && (
                      <div className="card-meta" style={{ display: "block" }}>
                        {g.why}
                      </div>
                    )}
                  </div>
                  <div className="card-actions">
                    <Dropdown
                      menu={{
                        items: [
                          { key: "edit", icon: <EditOutlined />, label: "编辑" },
                          ...(g.stage === "active"
                            ? [{ key: "done", icon: <CheckOutlined />, label: "标记达成" }]
                            : [{ key: "reactivate", icon: <RollbackOutlined />, label: "重新进行" }]),
                          ...(g.stage !== "archived" ? [{ key: "archive", icon: <PauseOutlined />, label: "搁置" }] : []),
                          { type: "divider" as const },
                          { key: "delete", icon: <DeleteOutlined />, label: "删除", danger: true },
                        ],
                        onClick: ({ key }) => {
                          if (key === "edit") openEditor(g);
                          if (key === "done") updateGoal.mutate({ id: g.id, body: { stage: "done" } });
                          if (key === "reactivate") updateGoal.mutate({ id: g.id, body: { stage: "active" } });
                          if (key === "archive") updateGoal.mutate({ id: g.id, body: { stage: "archived" } });
                          if (key === "delete") confirmRemove(g);
                        },
                      }}
                    >
                      <Button variant="icon" ariaLabel="更多操作" icon={<MoreOutlined />} />
                    </Dropdown>
                    {/* 删除直接摆在卡片上：藏在菜单最底下等于没有 */}
                    <Popconfirm
                      title="删除这个目标？"
                      description="进度记录会一并删除，无法恢复。"
                      okText="删除"
                      cancelText="取消"
                      okButtonProps={{ danger: true }}
                      onConfirm={() => removeGoal.mutate(g.id)}
                    >
                      <Button variant="icon" ariaLabel="删除目标" className="is-danger" icon={<DeleteOutlined />} />
                    </Popconfirm>
                  </div>
                </div>

                <div style={{ marginTop: 14 }}>
                  <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 8 }}>
                    <span className="goal-amount">
                      <b key={g.progressValue}>{g.progressValue.toLocaleString("zh-CN")}</b>
                      <span style={{ fontSize: "var(--fs-md)", color: "var(--text-3)", fontWeight: 400, marginLeft: 6 }}>
                        / {g.targetValue.toLocaleString("zh-CN")} {g.unit ?? ""}
                      </span>
                    </span>
                    <span className="mono" style={{ color: percent >= 100 ? "var(--green)" : "var(--yellow-ink)" }}>
                      {percent}%
                    </span>
                  </div>
                  <SegBar filled={segFilled(percent)} />
                </div>

                {(g.progressHistory?.length ?? 0) > 0 && (
                  <details style={{ marginTop: 10, fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
                    <summary style={{ cursor: "pointer" }}>最近进度 · {g.progressHistory?.length} 条</summary>
                    <div style={{ display: "grid", gap: 4, marginTop: 7 }}>
                      {g.progressHistory?.map((entry) => (
                        <div key={entry.id} style={{ display: "flex", gap: 8, justifyContent: "space-between" }}>
                          <span>{entry.delta > 0 ? "+" : ""}{entry.delta} → {entry.valueAfter}{g.unit ?? ""}</span>
                          <span className="mono">{new Date(entry.createdAt).toLocaleDateString()}</span>
                        </div>
                      ))}
                    </div>
                  </details>
                )}

                <EntityLinks sourceType="goal" sourceId={g.id} />

                <div className="card-foot">
                  <span style={{ color: deadline?.urgent ? "var(--orange)" : undefined }}>
                    {deadline ? deadline.text : "无截止日"}
                  </span>
                  {g.stage === "active" && (
                    <div style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: "auto" }}>
                      <Button size="sm" onClick={() => bumpGoal.mutate({ id: g.id, delta: 1 })}>+1</Button>
                      <InputNumber
                        size="small"
                        value={delta || undefined}
                        placeholder="±N"
                        onChange={(v) => setBumpDraft((d) => ({ ...d, [g.id]: v ?? 0 }))}
                        style={{ width: 64 }}
                      />
                      <Button size="sm" disabled={!delta} onClick={() => bumpGoal.mutate({ id: g.id, delta: delta || 0 })}>
                        推进
                      </Button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Modal
        title={editing ? "编辑目标" : "新建目标"}
        open={creating || Boolean(editing)}
        onCancel={() => {
          setCreating(false);
          setEditing(null);
        }}
        onOk={() => void submitForm()}
        okText={editing ? "保存" : "创建"}
        cancelText="取消"
        destroyOnHidden
        confirmLoading={createGoal.isPending || updateGoal.isPending}
      >
        <Form form={form} layout="vertical">
          <Form.Item name="title" label="目标" rules={[{ required: true, message: "标题不能为空" }]}>
            <Input placeholder="比如：今年读完 12 本书" maxLength={120} />
          </Form.Item>
          <Form.Item name="why" label="为什么想做">
            <Input.TextArea rows={2} placeholder="给自己的理由（可选）" maxLength={500} />
          </Form.Item>
          <div className="grid grid-cols-3 gap-x-3">
            <Form.Item name="targetValue" label="目标值" rules={[{ required: true }]}>
              <InputNumber min={1} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item name="unit" label="单位">
              <Input placeholder="本 / km / 元" maxLength={10} />
            </Form.Item>
            <Form.Item name="deadline" label="截止日">
              <DatePicker style={{ width: "100%" }} />
            </Form.Item>
          </div>
        </Form>
      </Modal>
    </div>
  );
}

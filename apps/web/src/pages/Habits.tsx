import { QueryError } from "../components/ui/query-error";
import { useFeedback, WorkspaceDialog, ConfirmAction } from "@/components/ui/overlays";
import { TextInput, NumberInput } from "@/components/ui/fields";
import { Combobox } from "@/components/ui/combobox";
import { useWorkspaceForm, useFieldValue, WorkspaceForm, FormField } from "@/components/ui/form";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LucideTrash2, LucidePencil } from "lucide-react";
import { HABIT_CADENCES, HABIT_CADENCE_LABEL, localDay } from "@lifeos/shared";
import { api } from "../lib/api";
import type { HabitItem } from "../lib/types";
import { Bar, Button, EmptyState, Loading } from "../components/ui";
import { useStagger } from "../components/motion/Reveal";


interface HabitFormValues {
  name: string;
  emoji: string;
  accent: string;
  cadence: "daily" | "weekly";
  weeklyGoal?: number | null;
}

const EMOJI_CHOICES = ["🌅", "📖", "💧", "🏃", "🧘", "💪", "🥗", "🌙", "✍️", "🎸", "🧹", "🗓️", "💊", "🌱"];

/** 近 28 天的日期列表（升序，最后一个是今天） */
function last28Days(): string[] {
  const out: string[] = [];
  for (let i = 27; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    out.push(localDay(d));
  }
  return out;
}

export function HabitsPage() {
  const { message } = useFeedback();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<HabitItem | null>(null);
  const [creating, setCreating] = useState(false);
  const form = useWorkspaceForm<HabitFormValues>();

  const habits = useQuery({ queryKey: ["habits"], queryFn: () => api.get<HabitItem[]>("/habits") });
  const grid = useStagger<HTMLDivElement>();

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["habits"] });
    void qc.invalidateQueries({ queryKey: ["overview"] });
  };

  const toggleCheck = useMutation({
    mutationFn: ({ id, day }: { id: number; day?: string }) => api.post(`/habits/${id}/checks`, day ? { day } : {}),
    onSuccess: invalidate,
    onError: (e: Error) => void message.error(e.message),
  });
  const createHabit = useMutation({
    mutationFn: (body: HabitFormValues) => api.post("/habits", body),
    onSuccess: () => {
      invalidate();
      setCreating(false);
      void message.success("习惯已建立，从今天开始");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const updateHabit = useMutation({
    mutationFn: ({ id, body }: { id: number; body: Partial<HabitFormValues> }) => api.patch(`/habits/${id}`, body),
    onSuccess: () => {
      invalidate();
      setEditing(null);
      void message.success("已保存");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const removeHabit = useMutation({
    mutationFn: (id: number) => api.del(`/habits/${id}`),
    onSuccess: () => {
      invalidate();
      void message.success("已删除（含打卡记录）");
    },
  });

  const openEditor = (habit: HabitItem | null) => {
    if (habit) {
      setEditing(habit);
      form.setFieldsValue({
        name: habit.name,
        emoji: habit.emoji,
        accent: habit.accent,
        cadence: habit.cadence,
        weeklyGoal: habit.weeklyGoal ?? 3,
      });
    } else {
      setCreating(true);
      form.setFieldsValue({ name: "", emoji: "🌱", accent: "#ffe600", cadence: "daily", weeklyGoal: 3 });
    }
  };

  const submitForm = async () => {
    const values = await form.validateFields().catch(() => null);
    if (!values) return;
    const body: HabitFormValues = {
      ...values,
      weeklyGoal: values.cadence === "weekly" ? (values.weeklyGoal ?? 3) : undefined,
    };
    if (editing) updateHabit.mutate({ id: editing.id, body });
    else createHabit.mutate(body);
  };

  const days = last28Days();
  const today = localDay();
  const cadence = useFieldValue("cadence", form);
  const rows = habits.data ?? [];

  return (
    <div>
      <Button variant="primary" onClick={() => openEditor(null)}>新建习惯</Button>
      {habits.isError && !habits.data ? <QueryError retry={() => habits.refetch()} /> : habits.isLoading ? (
        <Loading label="LOADING HABITS" />
      ) : rows.length === 0 ? (
        <div className="panel" style={{ marginTop: 14 }}>
          <EmptyState code="NO HABITS">还没有习惯，建一个吧</EmptyState>
        </div>
      ) : (
        <div ref={grid.ref} className={`card-grid ${grid.className}`}>
          {rows.map((h) => {
            const checkedSet = new Set(h.recentDays);
            // 进度：daily 用今日是否打卡；weekly 用本周次数 / 目标
            const pct = h.cadence === "weekly" ? Math.min(1, h.weekCount / (h.weeklyGoal ?? 3)) : h.checkedToday ? 1 : 0;
            return (
              <article className="card" key={h.id}>
                <div className="card-head">
                  <div style={{ display: "flex", alignItems: "center", gap: 11, minWidth: 0 }}>
                    <span style={{ fontSize: 22, lineHeight: 1 }}>{h.emoji}</span>
                    <div style={{ minWidth: 0 }}>
                      <h3 className="card-title" style={{ fontSize: "var(--fs-lg)" }}>
                        {h.name}
                      </h3>
                      <div className="card-meta">
                        <span>{HABIT_CADENCE_LABEL[h.cadence]}</span>
                        {h.cadence === "weekly" && <span>每周 {h.weeklyGoal} 次</span>}
                      </div>
                    </div>
                  </div>
                  <div className="card-actions">
                    <Button variant="icon" ariaLabel="编辑" onClick={() => openEditor(h)} icon={<LucidePencil />} />
                    <ConfirmAction
                      title="删除这个习惯？"
                      description="所有打卡记录会一并删除。"
                      okText="删除"
                      cancelText="取消"
                      okButtonProps={{ danger: true }}
                      onConfirm={() => removeHabit.mutate(h.id)}
                    >
                      <Button variant="icon" ariaLabel="删除" className="is-danger" icon={<LucideTrash2 />} />
                    </ConfirmAction>
                  </div>
                </div>

                <div className="card-foot">
                  {h.cadence === "daily" ? (
                    <>
                      <span>
                        连续 <b>{h.streak}</b> 天
                      </span>
                      <span>
                        本月 <b>{h.monthCount}</b> 次
                      </span>
                    </>
                  ) : (
                    <>
                      <span>
                        本周 <b>{h.weekCount}</b>/{h.weeklyGoal ?? 3}
                      </span>
                      <span>
                        连续 <b>{h.streak}</b> 周
                      </span>
                    </>
                  )}
                  <Button
                    variant={h.checkedToday ? "ghost" : "primary"}
                    onClick={() => toggleCheck.mutate({ id: h.id })}
                    disabled={toggleCheck.isPending && toggleCheck.variables?.id === h.id}
                    className="ml-auto"
                  >
                    {h.checkedToday ? "已打卡 ✓" : "打卡"}
                  </Button>
                </div>

                <div style={{ marginTop: 10 }}>
                  <Bar value={pct} />
                </div>

                {/* 28 天日历条：可补打卡 */}
                <div style={{ marginTop: 14 }}>
                  <div style={{ display: "flex", alignItems: "flex-end", gap: 2 }}>
                    {days.map((d) => {
                      const checked = checkedSet.has(d);
                      const isToday = d === today;
                      return (
                        <ConfirmAction
                          key={d}
                          title={`${checked ? "取消这一天" : "补打卡"} ${d.slice(5)}？`}
                          okText="确定"
                          cancelText="算了"
                          onConfirm={() => toggleCheck.mutate({ id: h.id, day: d })}
                        >
                          <button
                            type="button"
                            aria-label={`${d} ${checked ? "已打卡" : "未打卡"}`}
                            style={{
                              flex: 1,
                              height: 22,
                              padding: 0,
                              border: isToday ? "1px solid var(--yellow)" : "1px solid transparent",
                              background: checked ? "var(--yellow)" : "var(--line-2)",
                              cursor: "pointer",
                              transition: "background var(--t-fast) var(--ease)",
                            }}
                          />
                        </ConfirmAction>
                      );
                    })}
                  </div>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      marginTop: 6,
                      fontSize: "var(--fs-micro)",
                      color: "var(--text-4)",
                    }}
                  >
                    <span>28 天前</span>
                    <span>今天</span>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <WorkspaceDialog
        title={editing ? "编辑习惯" : "新建习惯"}
        open={creating || Boolean(editing)}
        onCancel={() => {
          setCreating(false);
          setEditing(null);
        }}
        onOk={() => void submitForm()}
        okText={editing ? "保存" : "创建"}
        cancelText="取消"
        confirmLoading={createHabit.isPending || updateHabit.isPending}
      >
        <WorkspaceForm form={form}>
          <FormField name="name" label="名称" rules={[{ required: true, message: "名称不能为空" }]}>
            <TextInput placeholder="比如：早起 7:00" maxLength={60} />
          </FormField>
          <FormField name="emoji" label="图标">
            <Combobox
              options={EMOJI_CHOICES.map((e) => ({ value: e, label: e }))}
            />
          </FormField>
          <div className="grid grid-cols-2 gap-x-3">
            <FormField name="cadence" label="节奏" initialValue="daily">
              <Combobox options={HABIT_CADENCES.map((c) => ({ value: c, label: HABIT_CADENCE_LABEL[c] }))} />
            </FormField>
            {cadence === "weekly" && (
              <FormField name="weeklyGoal" label="每周目标（次）">
                <NumberInput min={1} max={7} style={{ width: "100%" }} />
              </FormField>
            )}
          </div>
          {/* accent 字段保留但不再作为视觉主色：终末地风格里颜色是语义信号，不做装饰 */}
          <FormField name="accent" hidden>
            <TextInput />
          </FormField>
        </WorkspaceForm>
      </WorkspaceDialog>
    </div>
  );
}

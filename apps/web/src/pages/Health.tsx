import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Form, Input, InputNumber, Modal, Switch } from "antd";
import { CloudDownloadOutlined, MinusOutlined, PlusOutlined, SettingOutlined } from "@ant-design/icons";
import { EXERCISE_KINDS, HEALTH_GOALS } from "@lifeos/shared";
import dayjs from "dayjs";
import { api } from "../lib/api";
import { todayStr } from "../lib/format";
import type { HealthLog, HealthSource } from "../lib/types";
import { LineChart } from "../components/LineChart";
import { Bar, Button, Chip, Loading, Panel } from "../components/ui";
import { PageHead } from "../components/layout/PageHead";

/** 今天这一行在本地先改、即时落库（单用户本地工具，冲突面为零） */
interface TodayDraft {
  weightKg?: number | null;
  exerciseMinutes?: number | null;
  exerciseKind?: string | null;
  sleepMinutes?: number | null;
  sleepWindow?: string | null;
  deepSleepPct?: number | null;
  morningPulse?: number | null;
}

interface SourceFormValues {
  url?: string;
  weightPath?: string;
  exercisePath?: string;
  sleepPath?: string;
  deepSleepPath?: string;
  morningPulsePath?: string;
  enabled?: boolean;
}

interface SourceBody {
  url?: string | null;
  weightPath?: string | null;
  exercisePath?: string | null;
  sleepPath?: string | null;
  deepSleepPath?: string | null;
  morningPulsePath?: string | null;
  enabled?: boolean;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** 条形组：每日一根柱，虚线为目标线。柱用蓝（量值），目标线用黄 */
function DayBars({
  values,
  labels,
  goal,
  unit,
  goalLabel,
}: {
  values: (number | null)[];
  labels: string[];
  goal?: number | null;
  unit?: string;
  goalLabel?: string;
}) {
  const shown = values.filter((v): v is number => v != null);
  const max = Math.max(...shown, goal ?? 0, 1) * 1.15;
  return (
    <div className="day-bars">
      <div style={{ position: "relative", display: "flex", height: 112, alignItems: "flex-end", gap: 5 }}>
        {goal != null && (
          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: `${(goal / max) * 100}%`,
              borderTop: "1px dashed var(--yellow)",
              pointerEvents: "none",
            }}
          >
            <span className="mono" style={{ position: "absolute", top: -15, right: 0, fontSize: "var(--fs-micro)", color: "var(--yellow-ink)" }}>
              {goalLabel ?? `目标 ${goal}${unit ?? ""}`}
            </span>
          </div>
        )}
        {values.map((v, i) => (
          <div key={i} style={{ flex: 1, height: "100%", display: "flex", flexDirection: "column", justifyContent: "flex-end" }} title={labels[i]}>
            <div
              className="chart-column"
              style={{
                width: "100%",
                height: v == null ? 2 : `${Math.max(4, (v / max) * 100)}%`,
                background: v == null ? "var(--line-2)" : "var(--blue)",
                opacity: v == null ? 1 : 0.9,
                transition: "height var(--t-slow) var(--ease)",
              }}
            />
          </div>
        ))}
      </div>
      <div className="day-labels mono">
        {labels.map((label, i) => {
          const split = label.lastIndexOf(".") + 1;
          return (
            <span key={i} title={label}>
              <span>{label.slice(0, split)}</span>{label.slice(split)}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function HealthPage() {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const today = todayStr();
  const [sourceOpen, setSourceOpen] = useState(false);
  const [sourceForm] = Form.useForm<SourceFormValues>();

  const logs = useQuery({ queryKey: ["health"], queryFn: () => api.get<HealthLog[]>("/health?days=120") });
  const source = useQuery({ queryKey: ["health-source"], queryFn: () => api.get<HealthSource>("/health/source") });

  const [draft, setDraft] = useState<TodayDraft>({});
  const todayRow = useMemo(() => (logs.data ?? []).find((l) => l.day === today), [logs.data, today]);

  useEffect(() => {
    if (!todayRow) return;
    setDraft({
      weightKg: todayRow.weightKg ?? null,
      exerciseMinutes: todayRow.exerciseMinutes ?? null,
      exerciseKind: todayRow.exerciseKind ?? null,
      sleepMinutes: todayRow.sleepMinutes ?? null,
      sleepWindow: todayRow.sleepWindow ?? null,
      deepSleepPct: todayRow.deepSleepPct ?? null,
      morningPulse: todayRow.morningPulse ?? null,
    });
  }, [todayRow?.day, todayRow?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveToday = useMutation({
    mutationFn: (body: TodayDraft) => api.put<HealthLog>(`/health/${today}`, body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["health"] });
      void qc.invalidateQueries({ queryKey: ["overview"] });
    },
    onError: (e: Error) => void message.error(e.message),
  });

  const patchToday = (patch: TodayDraft) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    saveToday.mutate(next);
  };

  const saveSource = useMutation({
    mutationFn: (body: SourceBody) => api.put<HealthSource>("/health/source", body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["health-source"] });
      void message.success("数据源已保存");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const fetchNow = useMutation({
    mutationFn: () => api.post<{ ok: boolean; written: number }>("/health/fetch"),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ["health"] });
      void qc.invalidateQueries({ queryKey: ["health-source"] });
      void message.success(`同步完成，写入了 ${res.written} 个字段`);
    },
    onError: (e: Error) => void message.error(e.message),
  });

  const openSourceEditor = () => {
    const s = source.data;
    sourceForm.setFieldsValue({
      url: s?.url ?? undefined,
      weightPath: s?.weightPath ?? undefined,
      exercisePath: s?.exercisePath ?? undefined,
      sleepPath: s?.sleepPath ?? undefined,
      deepSleepPath: s?.deepSleepPath ?? undefined,
      morningPulsePath: s?.morningPulsePath ?? undefined,
      enabled: s?.enabled ?? false,
    });
    setSourceOpen(true);
  };

  const submitSource = async () => {
    const v = await sourceForm.validateFields();
    saveSource.mutate({
      url: v.url ?? null,
      weightPath: v.weightPath ?? null,
      exercisePath: v.exercisePath ?? null,
      sleepPath: v.sleepPath ?? null,
      deepSleepPath: v.deepSleepPath ?? null,
      morningPulsePath: v.morningPulsePath ?? null,
      enabled: v.enabled ?? false,
    });
    setSourceOpen(false);
  };

  const all = logs.data ?? [];
  const weightSeries = useMemo(
    () => all.filter((l) => l.weightKg != null).map((l) => ({ value: l.weightKg as number, takenAt: l.day })),
    [all],
  );
  const weightDelta = useMemo(() => {
    if (weightSeries.length < 2) return null;
    const first = weightSeries[Math.max(0, weightSeries.length - 15)]?.value ?? 0;
    const last = weightSeries[weightSeries.length - 1]?.value ?? 0;
    return round1(last - first);
  }, [weightSeries]);

  const last7 = useMemo(() => {
    const days = Array.from({ length: 7 }, (_, i) => dayjs(today).subtract(6 - i, "day").format("YYYY-MM-DD"));
    const byDay = new Map(all.map((l) => [l.day, l]));
    const WEEK = ["一", "二", "三", "四", "五", "六", "日"];
    return {
      labels: days.map((d) => WEEK[(dayjs(d).day() + 6) % 7] ?? ""),
      values: days.map((d) => byDay.get(d)?.exerciseMinutes ?? null),
    };
  }, [all, today]);
  const weekExercise = last7.values.reduce<number>((s, v) => s + (v ?? 0), 0);
  const exercisePct = Math.min(1, weekExercise / HEALTH_GOALS.weeklyExerciseMinutes);

  const last14Sleep = useMemo(() => {
    const days = Array.from({ length: 14 }, (_, i) => dayjs(today).subtract(13 - i, "day").format("YYYY-MM-DD"));
    const byDay = new Map(all.map((l) => [l.day, l]));
    const values = days.map((d) => {
      const m = byDay.get(d)?.sleepMinutes;
      return m == null ? null : round1(m / 60);
    });
    const shown = values.filter((v): v is number => v != null);
    const avg = shown.length ? round1(shown.reduce((s, v) => s + v, 0) / shown.length) : null;
    return { labels: days.map((d) => dayjs(d).format("M.D")), values, avg };
  }, [all, today]);

  const last14Pulse = useMemo(() => {
    const days = Array.from({ length: 14 }, (_, i) => dayjs(today).subtract(13 - i, "day").format("YYYY-MM-DD"));
    const byDay = new Map(all.map((l) => [l.day, l]));
    const points = days
      .map((d) => ({ value: byDay.get(d)?.morningPulse ?? null, takenAt: d }))
      .filter((p): p is { value: number; takenAt: string } => p.value != null);
    const avg = points.length
      ? Math.round(points.reduce((s, p) => s + p.value, 0) / points.length)
      : null;
    return { points, avg };
  }, [all, today]);
  const pulseDelta = draft.morningPulse != null && last14Pulse.avg != null ? draft.morningPulse - last14Pulse.avg : null;

  const sleepHours = draft.sleepMinutes != null ? round1(draft.sleepMinutes / 60) : null;
  const src = source.data;

  return (
    <div>
      <PageHead
        eyebrow="HEALTH"
        title="健康记录"
        desc="每天一行：体重、晨脉、运动、睡眠。手动记，或者接手表的 JSON 接口自动采集"
        actions={
          <>
            {src?.enabled && <Chip tone="green">自动采集中</Chip>}
            {src?.lastError && <Chip tone="red" >上次同步失败</Chip>}
            <Button variant="ghost" onClick={() => fetchNow.mutate()} disabled={fetchNow.isPending} icon={<CloudDownloadOutlined />}>
              立即同步
            </Button>
            <Button variant="ghost" onClick={openSourceEditor} icon={<SettingOutlined />}>数据源</Button>
          </>
        }
      />

      {logs.isLoading ? (
        <Loading label="LOADING HEALTH" />
      ) : (
        <>
          {/* 今日四联：主值 + 调节控件 */}
          <div className="card-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", marginTop: 18 }}>
            {/* 体重 */}
            <article className="card">
              <div className="field-k">今日体重</div>
              <div style={{ display: "flex", alignItems: "baseline", gap: 5, marginTop: 8 }}>
                <span className="mono" style={{ fontSize: 28, fontWeight: 500, lineHeight: 1 }}>
                  {draft.weightKg != null ? draft.weightKg.toFixed(1) : "—"}
                </span>
                <span style={{ fontSize: "var(--fs-md)", color: "var(--text-3)" }}>kg</span>
                {weightDelta != null && weightDelta !== 0 && (
                  <span style={{ marginLeft: 8, fontSize: "var(--fs-xs)", color: weightDelta < 0 ? "var(--green)" : "var(--text-3)" }}>
                    {weightDelta > 0 ? "+" : ""}
                    {weightDelta} kg · 近两周
                  </span>
                )}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 12 }}>
                <Button variant="icon" ariaLabel="体重减 0.1" onClick={() => patchToday({ weightKg: round1((draft.weightKg ?? 70) - 0.1) })} icon={<MinusOutlined />} />
                <InputNumber
                  value={draft.weightKg ?? undefined}
                  min={20}
                  max={400}
                  step={0.1}
                  style={{ width: 96 }}
                  onChange={(v) => setDraft((d) => ({ ...d, weightKg: v ?? null }))}
                  onBlur={() => draft.weightKg != null && patchToday({ weightKg: draft.weightKg })}
                  onPressEnter={() => draft.weightKg != null && patchToday({ weightKg: draft.weightKg })}
                />
                <Button variant="icon" ariaLabel="体重加 0.1" onClick={() => patchToday({ weightKg: round1((draft.weightKg ?? 70) + 0.1) })} icon={<PlusOutlined />} />
              </div>
            </article>

            {/* 晨脉 */}
            <article className="card">
              <div className="field-k">今日晨脉</div>
              <div style={{ display: "flex", alignItems: "baseline", gap: 5, marginTop: 8 }}>
                <span className="mono" style={{ fontSize: 28, fontWeight: 500, lineHeight: 1 }}>
                  {draft.morningPulse ?? "—"}
                </span>
                <span style={{ fontSize: "var(--fs-md)", color: "var(--text-3)" }}>次/分钟</span>
                {pulseDelta != null && pulseDelta !== 0 && (
                  <span style={{ marginLeft: 8, fontSize: "var(--fs-xs)", color: pulseDelta > 0 ? "var(--yellow-ink)" : "var(--green)" }}>
                    {pulseDelta > 0 ? "+" : ""}
                    {pulseDelta} 次 · 较近两周均值
                  </span>
                )}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 12 }}>
                <Button variant="icon" ariaLabel="晨脉减 1" onClick={() => patchToday({ morningPulse: Math.max(30, (draft.morningPulse ?? 70) - 1) })} icon={<MinusOutlined />} />
                <InputNumber
                  value={draft.morningPulse ?? undefined}
                  min={30}
                  max={250}
                  step={1}
                  style={{ width: 96 }}
                  onChange={(v) => setDraft((d) => ({ ...d, morningPulse: v ?? null }))}
                  onBlur={() => draft.morningPulse != null && patchToday({ morningPulse: draft.morningPulse })}
                  onPressEnter={() => draft.morningPulse != null && patchToday({ morningPulse: draft.morningPulse })}
                />
                <Button variant="icon" ariaLabel="晨脉加 1" onClick={() => patchToday({ morningPulse: Math.min(250, (draft.morningPulse ?? 70) + 1) })} icon={<PlusOutlined />} />
              </div>
              <div style={{ marginTop: 10, fontSize: "var(--fs-micro)", color: "var(--text-4)" }}>
                起床后静息测量 · 参考 60–100 次/分钟
              </div>
            </article>

            {/* 运动 */}
            <article className="card">
              <div className="field-k">今日运动</div>
              <div style={{ display: "flex", alignItems: "baseline", gap: 5, marginTop: 8 }}>
                <span className="mono" style={{ fontSize: 28, fontWeight: 500, lineHeight: 1 }}>
                  {draft.exerciseMinutes ?? "—"}
                </span>
                <span style={{ fontSize: "var(--fs-md)", color: "var(--text-3)" }}>
                  分钟{draft.exerciseKind ? ` · ${draft.exerciseKind}` : ""}
                </span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 12 }}>
                <Button variant="icon" ariaLabel="运动减 5 分钟" onClick={() => patchToday({ exerciseMinutes: Math.max(0, (draft.exerciseMinutes ?? 0) - 5) })} icon={<MinusOutlined />} />
                <InputNumber
                  value={draft.exerciseMinutes ?? undefined}
                  min={0}
                  max={1440}
                  step={5}
                  style={{ width: 96 }}
                  onChange={(v) => setDraft((d) => ({ ...d, exerciseMinutes: v ?? null }))}
                  onBlur={() => draft.exerciseMinutes != null && patchToday({ exerciseMinutes: draft.exerciseMinutes })}
                  onPressEnter={() => draft.exerciseMinutes != null && patchToday({ exerciseMinutes: draft.exerciseMinutes })}
                />
                <Button variant="icon" ariaLabel="运动加 5 分钟" onClick={() => patchToday({ exerciseMinutes: (draft.exerciseMinutes ?? 0) + 5 })} icon={<PlusOutlined />} />
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 10 }}>
                {EXERCISE_KINDS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    className="chip"
                    onClick={() => patchToday({ exerciseKind: draft.exerciseKind === k ? null : k })}
                    style={{
                      cursor: "pointer",
                      background: draft.exerciseKind === k ? "var(--yellow-bg)" : "transparent",
                      borderColor: draft.exerciseKind === k ? "var(--yellow-line)" : "var(--line-2)",
                      color: draft.exerciseKind === k ? "var(--yellow-ink)" : "var(--text-2)",
                    }}
                  >
                    {k}
                  </button>
                ))}
              </div>
            </article>

            {/* 睡眠 */}
            <article className="card">
              <div className="field-k">昨晚睡眠</div>
              <div style={{ display: "flex", alignItems: "baseline", gap: 5, marginTop: 8 }}>
                <span className="mono" style={{ fontSize: 28, fontWeight: 500, lineHeight: 1 }}>{sleepHours ?? "—"}</span>
                <span style={{ fontSize: "var(--fs-md)", color: "var(--text-3)" }}>小时</span>
                {draft.deepSleepPct != null && (
                  <span style={{ marginLeft: 8, fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>深睡 {draft.deepSleepPct}%</span>
                )}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 12 }}>
                <InputNumber
                  value={sleepHours ?? undefined}
                  min={0}
                  max={24}
                  step={0.25}
                  style={{ width: 96 }}
                  onChange={(v) => setDraft((d) => ({ ...d, sleepMinutes: v == null ? null : Math.round(v * 60) }))}
                  onBlur={() => draft.sleepMinutes != null && patchToday({ sleepMinutes: draft.sleepMinutes })}
                  onPressEnter={() => draft.sleepMinutes != null && patchToday({ sleepMinutes: draft.sleepMinutes })}
                />
                <Input
                  placeholder="23:40–07:10"
                  value={draft.sleepWindow ?? undefined}
                  maxLength={40}
                  style={{ width: 130 }}
                  onChange={(e) => setDraft((d) => ({ ...d, sleepWindow: e.target.value || null }))}
                  onPressEnter={() => patchToday({ sleepWindow: draft.sleepWindow ?? null })}
                  onBlur={() => patchToday({ sleepWindow: draft.sleepWindow ?? null })}
                />
              </div>
              <div style={{ marginTop: 10, fontSize: "var(--fs-micro)", color: "var(--text-4)" }}>
                目标 {HEALTH_GOALS.sleepMinutes / 60} 小时 · 手表数据可自动同步
              </div>
            </article>
          </div>

          <div style={{ marginTop: 12 }}>
            <Panel
              no="01"
              title="体重 · 90 天"
              count={weightDelta != null ? `${weightDelta <= 0 ? "" : "+"}${weightDelta} kg（近两周）` : undefined}
            >
              <div className="panel-body-pad">
                <LineChart points={weightSeries} height={200} formatValue={(v) => `${v.toFixed(1)} kg`} />
              </div>
            </Panel>
          </div>

          <div style={{ marginTop: 12 }}>
            <Panel
              no="02"
              title="晨脉 · 近 14 天"
              count={last14Pulse.avg != null ? `均值 ${last14Pulse.avg} 次/分钟` : "暂无数据"}
            >
              <div className="panel-body-pad">
                <LineChart points={last14Pulse.points} height={200} formatValue={(v) => `${v} 次/分`} />
              </div>
            </Panel>
          </div>

          <div className="cols cols--detail">
            <Panel
              no="03"
              title="运动 · 本周分钟"
              count={`${weekExercise} / ${HEALTH_GOALS.weeklyExerciseMinutes}`}
            >
              <div className="panel-body-pad">
                <div style={{ marginBottom: 12 }}>
                  <Bar value={exercisePct} thick />
                  {weekExercise >= HEALTH_GOALS.weeklyExerciseMinutes && (
                    <div style={{ marginTop: 8 }}>
                      <Chip tone="green">已达标</Chip>
                    </div>
                  )}
                </div>
                <DayBars
                  values={last7.values}
                  labels={last7.labels}
                  goal={Math.round(HEALTH_GOALS.weeklyExerciseMinutes / 7)}
                  unit="′"
                  goalLabel={`日均 ${Math.round(HEALTH_GOALS.weeklyExerciseMinutes / 7)}′`}
                />
              </div>
            </Panel>

            <Panel no="04" title="睡眠 · 近 14 天" count={last14Sleep.avg != null ? `均值 ${last14Sleep.avg}h` : "暂无数据"}>
              <div className="panel-body-pad">
                <DayBars
                  values={last14Sleep.values}
                  labels={last14Sleep.labels}
                  goal={HEALTH_GOALS.sleepMinutes / 60}
                  unit="h"
                  goalLabel={`目标 ${HEALTH_GOALS.sleepMinutes / 60}h`}
                />
              </div>
            </Panel>
          </div>
        </>
      )}

      <Modal
        title="健康数据源 · JSON 接口"
        open={sourceOpen}
        onCancel={() => setSourceOpen(false)}
        onOk={() => void submitSource()}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
        confirmLoading={saveSource.isPending}
      >
        <p style={{ margin: "0 0 14px", fontSize: "var(--fs-xs)", color: "var(--text-3)", lineHeight: 1.7 }}>
          填一个返回 JSON 的 http(s) 地址（比如手表 App 的开放接口），再用点路径取值；每天会自动同步一次。
        </p>
        <Form form={sourceForm} layout="vertical">
          <Form.Item name="url" label="数据地址" rules={[{ required: true, message: "填一个返回 JSON 的 http(s) 地址" }]}>
            <Input placeholder="https://api.example.com/wearables/today" />
          </Form.Item>
          <div className="grid grid-cols-2 gap-x-3">
            <Form.Item name="weightPath" label="体重路径（kg）" initialValue="weightKg">
              <Input placeholder="weightKg" />
            </Form.Item>
            <Form.Item name="exercisePath" label="运动路径（分钟）" initialValue="exerciseMinutes">
              <Input placeholder="exerciseMinutes" />
            </Form.Item>
            <Form.Item name="sleepPath" label="睡眠路径（分钟）" initialValue="sleepMinutes">
              <Input placeholder="sleepMinutes" />
            </Form.Item>
            <Form.Item name="deepSleepPath" label="深睡占比路径（%）">
              <Input placeholder="deepSleepPct（可选）" />
            </Form.Item>
            <Form.Item name="morningPulsePath" label="晨脉路径（次/分钟）">
              <Input placeholder="morningPulse（可选）" />
            </Form.Item>
          </div>
          <Form.Item name="enabled" label="自动采集（每天一次）" valuePropName="checked">
            <Switch />
          </Form.Item>
          {src?.lastFetchedAt && (
            <div className="mono" style={{ fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
              上次同步：{dayjs(src.lastFetchedAt).format("MM-DD HH:mm")}
              {src.lastError ? ` · 失败：${src.lastError}` : " · 成功"}
            </div>
          )}
        </Form>
      </Modal>
    </div>
  );
}

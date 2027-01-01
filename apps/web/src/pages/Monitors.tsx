import { QueryError } from "../components/ui/query-error";
import { useFeedback, WorkspaceDialog, Sheet, ConfirmAction, ActionMenu, Popover, Tooltip } from "@/components/ui/overlays";
import { TextInput, Textarea, NumberInput } from "@/components/ui/fields";
import { Combobox } from "@/components/ui/combobox";
import { useWorkspaceForm, useFieldValue, WorkspaceForm, FormField } from "@/components/ui/form";
import { Segmented } from "@/components/ui/index";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LucideArrowDown, LucideArrowUp, LucideCloudDownload, LucideTrash2, LucidePencil, LucideMinus, LucideEllipsis, LucidePlus } from "lucide-react";
import dayjs from "dayjs";
import { useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { formatValueOf } from "../lib/monitor-format";
import type { BuiltinSource, MonitorHistory, MonitorItem, MonitorSignal } from "../lib/types";
import { LineChart, Sparkline } from "../components/LineChart";
import { Button, Chip, EmptyState, Fields, Field, Loading, Row } from "../components/ui";
import { useStagger } from "../components/motion/Reveal";
import "../styles/discovery.css";
import { PageHead } from "../components/layout/PageHead";

interface MonitorFormValues {
  name: string;
  emoji: string;
  unit?: string;
  rule: "below" | "above";
  targetValue?: number | null;
  source: "manual" | "url" | "builtin";
  fetchUrl?: string | null;
  fetchPath?: string | null;
  fetchHeaders?: string | null;
  intervalMin: number;
  note?: string;
}

const INTERVAL_OPTIONS = [
  { label: "每 30 分钟", value: 30 },
  { label: "每小时", value: 60 },
  { label: "每 6 小时", value: 360 },
  { label: "每天", value: 1440 },
];

/** 信号 → 语义色。买入是需你行动 → 橙；其余保持中性 */
const SIGNAL_TONE: Record<MonitorSignal, { tone: "orange" | "yellow" | "default"; }> = {
  buy: { tone: "orange" },
  watch: { tone: "yellow" },
  high: { tone: "default" },
  none: { tone: "default" },
  empty: { tone: "default" },
};

function TrendArrow({ trend }: { trend: "up" | "down" | "flat" | "unknown" }) {
  if (trend === "up") return <span style={{ color: "var(--orange)" }}><LucideArrowUp /> 连涨</span>;
  if (trend === "down") return <span style={{ color: "var(--green)" }}><LucideArrowDown /> 连跌</span>;
  if (trend === "flat") return <span style={{ color: "var(--text-3)" }}><LucideMinus /> 平稳</span>;
  return null;
}

export function MonitorsPage() {
  const { message, modal } = useFeedback();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<MonitorItem | null>(null);
  const [creating, setCreating] = useState(false);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [detailDays, setDetailDays] = useState(90);
  const form = useWorkspaceForm<MonitorFormValues>();
  const [quickRecord, setQuickRecord] = useState<Record<number, number | undefined>>({});
  const grid = useStagger<HTMLDivElement>();

  const items = useQuery({ queryKey: ["monitors"], queryFn: () => api.get<MonitorItem[]>("/monitors") });
  const builtins = useQuery({
    queryKey: ["monitor-builtins"],
    queryFn: () => api.get<BuiltinSource[]>("/monitors/builtins"),

  });
  const detail = useQuery({
    queryKey: ["monitor-history", detailId, detailDays],
    queryFn: () => api.get<MonitorHistory>(`/monitors/${detailId}/history?days=${detailDays}`),
    enabled: detailId != null,
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["monitors"] });
    void qc.invalidateQueries({ queryKey: ["monitor-history"] });
    void qc.invalidateQueries({ queryKey: ["overview"] });
  };

  const createItem = useMutation({
    mutationFn: (body: MonitorFormValues) => api.post("/monitors", body),
    onSuccess: () => {
      invalidate();
      setCreating(false);
      void message.success("监控已建立");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const updateItem = useMutation({
    mutationFn: ({ id, body }: { id: number; body: Partial<MonitorFormValues> & { status?: "active" | "paused" } }) =>
      api.patch(`/monitors/${id}`, body),
    onSuccess: () => {
      invalidate();
      setEditing(null);
      void message.success("已保存");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const removeItem = useMutation({
    mutationFn: (id: number) => api.del(`/monitors/${id}`),
    onError: (e: Error) => void message.error(e.message),
    onSuccess: () => {
      invalidate();
      void message.success("已删除（含历史数据）");
    },
  });
  const addSample = useMutation({
    mutationFn: ({ id, value }: { id: number; value: number }) => api.post(`/monitors/${id}/samples`, { value }),
    onSuccess: (_, {id}) => {
      invalidate();
      setQuickRecord(s => ({...s, [id]: undefined}));
      void message.success("已记录");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const fetchNow = useMutation({
    mutationFn: (id: number) => api.post<{ ok: boolean; value?: number; error?: string }>(`/monitors/${id}/fetch`),
    onSuccess: (res) => {
      invalidate();
      if (res.ok) void message.success(`已采集：${res.value}`);
      else void message.error(`采集失败：${res.error}`);
    },
  });
  const removeSample = useMutation({
    mutationFn: ({ id, sid }: { id: number; sid: number }) => api.del(`/monitors/${id}/samples/${sid}`),
    onSuccess: () => {
      invalidate();
      void message.success("已删除该数据点");
    },
  });

  const source = useFieldValue("source", form) ?? "manual";
  const builtinKey = useFieldValue("fetchPath", form);

  const openEditor = (item: MonitorItem | null) => {
    if (item) {
      setEditing(item);
      form.setFieldsValue({
        name: item.name,
        emoji: item.emoji,
        unit: item.unit ?? undefined,
        rule: item.rule,
        targetValue: item.targetValue ?? undefined,
        source: item.source,
        fetchUrl: item.fetchUrl ?? undefined,
        fetchPath: item.fetchPath ?? undefined,
        fetchHeaders: item.fetchHeaders ?? undefined,
        intervalMin: item.intervalMin,
        note: item.note ?? undefined,
      });
    } else {
      setCreating(true);
      form.setFieldsValue({
        name: "",
        emoji: "",
        unit: undefined,
        rule: "below",
        targetValue: undefined,
        source: "manual",
        fetchUrl: undefined,
        fetchPath: undefined,
        fetchHeaders: undefined,
        intervalMin: 60,
        note: undefined,
      });
    }
  };

  const submitForm = async () => {
    const values = await form.validateFields().catch(() => null);
    if (!values) return;
    const body: MonitorFormValues = {
      ...values,
      targetValue: values.targetValue ?? null,
      fetchUrl: values.source === "url" ? values.fetchUrl : null,
      fetchPath: values.source === "manual" ? null : values.fetchPath,
      fetchHeaders: values.source === "url" ? values.fetchHeaders : null,
      intervalMin: values.source === "builtin" ? 1440 : values.intervalMin,
    };
    if (editing) updateItem.mutate({ id: editing.id, body });
    else createItem.mutate(body);
  };

  const [searchParams] = useSearchParams();
  const nameQuery = (searchParams.get("q") ?? "").trim();
  const follow = useMutation({
    mutationFn: (s: BuiltinSource) => api.post<{id:number}>("/monitors", {
      name:s.name,unit:s.unit,source:"builtin",fetchPath:s.key,intervalMin:1440,
    }),
    onSuccess: ({id}) => { invalidate(); fetchNow.mutate(id); },
    onError: (e:Error) => void message.error(e.message),
  });
  const rows = (items.data ?? []).filter((m) => !nameQuery || m.name.includes(nameQuery));

  return (
    <div>
      <PageHead
        title="监控提醒"
        actions={<Button variant="primary" onClick={() => openEditor(null)}>新建监控</Button>}
      />

      {builtins.data && items.data && <section className="panel disc-market">
        <h2>自选关注</h2><p>只采集你关注的项目，每天更新一次。可随时暂停或设置提醒线。</p>
        {["cny","usd"].map(unit=><div key={unit}><strong>{unit==="cny"?"汇率":"数字资产"}</strong>
          {builtins.data.filter(s=>s.key.endsWith("-"+unit)).map(s=>{
            const existing=items.data.find(m=>m.source==="builtin"&&m.fetchPath===s.key);
            return <button key={s.key} title={s.credit} disabled={follow.isPending||!!existing}
              data-active={!!existing} onClick={()=>follow.mutate(s)}>
              {existing?(existing.status==="paused"?"已暂停":"✓"):"＋"} {s.key.toUpperCase().replace("-"," / ")}
            </button>;
          })}</div>)}
      </section>}
      {items.isError && !items.data ? <QueryError retry={() => items.refetch()} /> : items.isLoading ? (
        <Loading label="LOADING MONITORS" />
      ) : (items.data ?? []).length === 0 ? (
        <div className="panel" style={{ marginTop: 14 }}>
          <EmptyState code="NO MONITORS">还没有监控项，比如盯一下硬盘价格</EmptyState>
        </div>
      ) : rows.length === 0 ? (
        <div className="panel" style={{ marginTop: 14 }}>
          <EmptyState code="NO MATCH">没有名称包含「{nameQuery}」的监控</EmptyState>
        </div>
      ) : (
        <div ref={grid.ref} className={`card-grid monitor-grid ${grid.className}`}>
          {rows.map((m) => {
            const tone = SIGNAL_TONE[m.advice.signal].tone;
            return (
              <article className="card" key={m.id} style={m.status === "paused" ? { opacity: 0.6 } : undefined}>
                <div className="card-head">
                  <div style={{ display: "flex", alignItems: "center", gap: 11, minWidth: 0 }}>
                    <Popover
                      onOpenChange={(open) => {
                        if (!open) return;
                        window.setTimeout(() => {
                          const input = document.querySelector<HTMLInputElement>(".work-popover input");
                          input?.focus();
                          input?.select();
                        }, 0);
                      }}
                      content={
                        <TextInput
                          autoFocus
                          maxLength={8}
                          defaultValue={m.emoji}
                          placeholder="自己填一个图标"
                          onPressEnter={(e) => {
                            if (e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat) return;
                            updateItem.mutate({ id: m.id, body: { emoji: e.currentTarget.value.trim() } });
                          }}
                        />
                      }
                    >
                      <button
                        type="button"
                        aria-label={`修改${m.name}的图标`}
                        title="修改图标"
                        style={{ fontSize: 22, lineHeight: 1, background: "none", border: 0, padding: 0, cursor: "pointer" }}
                      >
                        {m.emoji || "＋"}
                      </button>
                    </Popover>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <h3 className="card-title">{m.name}</h3>
                        {m.status === "paused" && <Chip>已暂停</Chip>}
                        <Chip>
                          {m.source === "builtin" ? "内置 · 每天" : m.source === "url" ? `自动 · ${m.intervalMin}分钟` : "手动"}
                        </Chip>
                      </div>
                      <div className="card-meta">
                        <span>
                          {m.targetValue != null
                            ? `目标 ${m.rule === "below" ? "≤" : "≥"} ${m.targetValue} ${m.unit ?? ""}`
                            : "未设目标价"}
                        </span>
                      </div>
                    </div>
                  </div>
                  <ActionMenu
                    menu={{
                      items: [
                        { key: "edit", icon: <LucidePencil />, label: "编辑" },
                        ...(m.source === "url" || m.source === "builtin" ? [{ key: "fetch", icon: <LucideCloudDownload />, label: "立即采集" }] : []),
                        m.status === "active" ? { key: "pause", label: "暂停" } : { key: "resume", label: "恢复" },
                        { type: "divider" as const },
                        { key: "delete", icon: <LucideTrash2 />, label: "删除", danger: true },
                      ],
                      onClick: ({ key }) => {
                        if (key === "edit") openEditor(m);
                        if (key === "fetch") fetchNow.mutate(m.id);
                        if (key === "pause") updateItem.mutate({ id: m.id, body: { status: "paused" } });
                        if (key === "resume") updateItem.mutate({ id: m.id, body: { status: "active" } });
                        if (key === "delete") modal.confirm({
                          title: "删除「" + m.name + "」？",
                          content: "所有历史数据点将一并删除，无法撤销。",
                          okText: "删除", cancelText: "取消", autoFocusButton: "cancel",
                          okButtonProps: { danger: true },
                          onOk: () => removeItem.mutateAsync(m.id),
                        });
                      },
                    }}
                  >
                    <Button variant="icon" ariaLabel="更多操作" icon={<LucideEllipsis />} />
                  </ActionMenu>
                </div>

                <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 12, marginTop: 14 }}>
                  <div>
                    <span className="mono" style={{ fontSize: 26, fontWeight: 500 }}>
                      {m.currentValue != null ? formatValueOf(m.currentValue) : "—"}
                    </span>
                    {m.unit && <span style={{ marginLeft: 5, fontSize: "var(--fs-md)", color: "var(--text-3)" }}>{m.unit}</span>}
                    <span style={{ marginLeft: 12, fontSize: "var(--fs-xs)" }}>
                      <TrendArrow trend={m.advice.trend} />
                    </span>
                  </div>
                  <Tooltip title={m.advice.reason}>
                    <span>
                      <Chip tone={tone}>{m.advice.label}</Chip>
                    </span>
                  </Tooltip>
                </div>

                <div style={{ marginTop: 12 }}>
                  <Sparkline points={m.spark} target={m.targetValue} tone={m.advice.signal === "buy" ? "orange" : "blue"} />
                </div>

                <div className="card-foot" style={{ marginTop: 12 }}>
                  <span style={{ fontSize: "var(--fs-xs)" }}>
                    {m.lastRecordAt ? `最近数据：${dayjs(m.lastRecordAt).format("MM-DD HH:mm")}` : "还没有数据点"}
                    {m.lastError && (
                      <Tooltip title={m.lastError}>
                        <span style={{ marginLeft: 8 }}>
                          <Chip tone="red">采集失败</Chip>
                        </span>
                      </Tooltip>
                    )}
                  </span>
                  <div style={{ display: "flex", gap: 6, marginLeft: "auto" }}>
                    {m.source !== "builtin" && (
                    <Popover
                      content={
                        <div style={{ display: "flex", gap: 6 }}>
                          <NumberInput
                            aria-label={m.name + " 新价格"}
                            autoFocus
                            onPressEnter={e => {
                              if (e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat || addSample.isPending) return;
                              const value = quickRecord[m.id];
                              if (value) addSample.mutate({id:m.id, value});
                            }}
                            placeholder={`新价格${m.unit ? `（${m.unit}）` : ""}`}
                            value={quickRecord[m.id]}
                            onChange={(v) => setQuickRecord((s) => ({ ...s, [m.id]: v ?? undefined }))}
                            style={{ width: 150 }}
                          />
                          <Button
                            variant="primary"
                            disabled={!quickRecord[m.id] || (addSample.isPending && addSample.variables?.id === m.id)}
                            onClick={() => {
                              const value = quickRecord[m.id];
                              if (value) addSample.mutate({ id: m.id, value });
                            }}
                          >
                            记录
                          </Button>
                        </div>
                      }
                    >
                      <Button variant="ghost" icon={<LucidePlus style={{ fontSize: 11 }} />}>记录价格</Button>
                    </Popover>
                    )}
                    <Button variant="ghost" onClick={() => setDetailId(m.id)}>详情</Button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Sheet
        title={detail?.data ? undefined : "监控详情"}
        open={detailId != null}
        onClose={() => setDetailId(null)}
        width={720}
      >
        {detail.data ? (
          <MonitorDetail
            item={rows.find((x) => x.id === detailId) as MonitorItem}
            history={detail.data}
            days={detailDays}
            onDaysChange={setDetailDays}
            onDeleteSample={(sid) => detailId != null && removeSample.mutate({ id: detailId, sid })}
            onAddValue={(value) => detailId != null && addSample.mutate({ id: detailId, value })}
          />
        ) : (
          <Loading label="LOADING" />
        )}
      </Sheet>

      <WorkspaceDialog
        title={editing ? "编辑监控" : "新建监控"}
        open={creating || Boolean(editing)}
        onCancel={() => {
          setCreating(false);
          setEditing(null);
        }}
        onOk={() => void submitForm()}
        okText={editing ? "保存" : "创建"}
        cancelText="取消"
        confirmLoading={createItem.isPending || updateItem.isPending}
      >
        <WorkspaceForm form={form}>
          <div className="grid grid-cols-[1fr_120px] gap-x-3">
            <FormField name="name" label="监控什么" rules={[{ required: true, message: "名称不能为空" }]}>
              <TextInput placeholder="比如：机械硬盘价格（4TB）" maxLength={60} />
            </FormField>
            <FormField name="emoji" label="图标">
              <TextInput maxLength={8} placeholder="自己填" />
            </FormField>
          </div>
          <div className="grid grid-cols-3 gap-x-3">
            <FormField name="rule" label="买入规则" initialValue="below">
              <Combobox
                options={[
                  { value: "below", label: "低于目标价买入" },
                  { value: "above", label: "高于目标价买入" },
                ]}
              />
            </FormField>
            <FormField name="targetValue" label="目标价">
              <NumberInput min={0.0001} style={{ width: "100%" }} placeholder="可选" />
            </FormField>
            <FormField name="unit" label="单位">
              <TextInput placeholder="元 / 元/克" maxLength={16} />
            </FormField>
          </div>
          <FormField name="source" label="数据来源" initialValue="manual">
            <Segmented
              options={[
                { label: "手动记录", value: "manual" },
                { label: "内置信息源", value: "builtin" },
                { label: "抓取 JSON", value: "url" },
              ]}
              onChange={(value) => {
                if (value !== "builtin") return;
                const path = form.getFieldValue("fetchPath");
                const known = (builtins.data ?? []).some((s) => s.key === path);
                if (!known) form.setFieldsValue({ fetchPath: undefined, intervalMin: 1440 });
              }}
            />
          </FormField>
          {source === "builtin" && (
            <FormField
              name="fetchPath"
              label="信息源"
              rules={[{ required: true, message: "选择一个内置信息源" }]}
              extra={
                builtinKey === "hdd-4tb-usd-tb"
                  ? "美国 4TB 最便宜标价 × 4 × 当天美元汇率，得到整盘人民币。图标自己填。"
                  : builtins.data?.find((s) => s.key === builtinKey)?.credit
              }
            >
              <Combobox
                placeholder="汇率、数字资产、黄金或硬盘指数"
                options={(builtins.data ?? []).map((s) => ({
                  value: s.key,
                  label: `${s.name}（${s.unit}）`,
                }))}
                onChange={(key: string) => {
                  const picked = builtins.data?.find((s) => s.key === key);
                  if (!picked) return;
                  const currentName = form.getFieldValue("name");
                  const known = (builtins.data ?? []).some((s) => s.name === currentName);
                  form.setFieldsValue({
                    unit: picked.unit,
                    intervalMin: 1440,
                    ...(currentName && !known ? {} : { name: picked.name }),
                  });
                }}
              />
            </FormField>
          )}
          {source === "url" && (
            <>
              <FormField name="fetchUrl" label="抓取地址" rules={[{ required: true, message: "填一个返回 JSON 的 http(s) 地址" }]}>
                <TextInput placeholder="https://api.example.com/latest" />
              </FormField>
              <div className="grid grid-cols-2 gap-x-3">
                <FormField name="fetchPath" label="取值路径" initialValue="rates.CNY">
                  <TextInput placeholder="比如 data.price" />
                </FormField>
                <FormField name="intervalMin" label="采集间隔" initialValue={60}>
                  <Combobox options={INTERVAL_OPTIONS} />
                </FormField>
              </div>
              <FormField name="fetchHeaders" label="请求头（可选）">
                <Textarea rows={2} placeholder={"Authorization: Bearer xxx\nAccept: application/json"} />
              </FormField>
            </>
          )}
          <FormField name="note" label="备注">
            <Textarea rows={2} placeholder="出手条件、比价渠道…（可选）" maxLength={500} />
          </FormField>
        </WorkspaceForm>
      </WorkspaceDialog>
    </div>
  );
}

/** 详情抽屉内容：大图 + 统计 + 数据点管理 */
function MonitorDetail({
  item,
  history,
  days,
  onDaysChange,
  onDeleteSample,
  onAddValue,
}: {
  item: MonitorItem;
  history: MonitorHistory;
  days: number;
  onDaysChange: (d: number) => void;
  onDeleteSample: (sid: number) => void;
  onAddValue: (value: number) => void;
}) {
  const [newValue, setNewValue] = useState<number | undefined>();
  const tone = SIGNAL_TONE[history.advice.signal].tone;

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 22 }}>{item.emoji}</span>
          <h3 className="drawer-sec-title" style={{ margin: 0, fontSize: "var(--fs-xl)" }}>{item.name}</h3>
        </div>
        <div className="seg-ctl">
          {[7, 30, 90, 365].map((d) => (
            <button key={d} type="button" className={days === d ? "on" : undefined} onClick={() => onDaysChange(d)}>
              {d === 365 ? "1 年" : `${d} 天`}
            </button>
          ))}
        </div>
      </div>

      <div
        style={{
          marginTop: 14,
          padding: "11px 14px",
          border: `1px solid ${tone === "orange" ? "var(--orange-line)" : "var(--line-2)"}`,
          background: tone === "orange" ? "var(--orange-bg)" : "var(--surface)",
          fontSize: "var(--fs-base)",
        }}
      >
        <Chip tone={tone}>{history.advice.label}</Chip>
        <span style={{ marginLeft: 10, color: "var(--text-2)" }}>{history.advice.reason}</span>
      </div>

      <div className="panel" style={{ marginTop: 12, padding: 14 }}>
        <LineChart points={history.samples.map((s) => ({ value: s.value, takenAt: s.takenAt }))} target={item.targetValue} />
      </div>

      <div style={{ marginTop: 12 }}>
        <Fields>
          <Field label="当前" value={history.stats.current != null ? formatValueOf(history.stats.current) : "—"} />
          <Field label="最低" value={history.stats.min != null ? formatValueOf(history.stats.min) : "—"} />
          <Field label="最高" value={history.stats.max != null ? formatValueOf(history.stats.max) : "—"} />
          <Field label="均值" value={history.stats.avg != null ? formatValueOf(history.stats.avg) : "—"} />
        </Fields>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 16 }}>
        <NumberInput placeholder="补录一个数据点" value={newValue} onChange={(v) => setNewValue(v ?? undefined)} style={{ width: 180 }} />
        <Button
          variant="primary"
          disabled={!newValue}
          onClick={() => {
            if (newValue) {
              onAddValue(newValue);
              setNewValue(undefined);
            }
          }}
        >
          补录
        </Button>
        <span className="mono" style={{ marginLeft: "auto", fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
          共 {history.stats.count} 个数据点
        </span>
      </div>

      <div className="panel" style={{ marginTop: 12, maxHeight: 288, overflowY: "auto" }}>
        {history.samples
          .slice()
          .reverse()
          .slice(0, 40)
          .map((s) => (
            <Row
              key={s.id}
              title={
                <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Chip>{s.source === "auto" ? "自动" : "手动"}</Chip>
                  <span className="mono" style={{ fontWeight: 500 }}>
                    {formatValueOf(s.value)} {item.unit ?? ""}
                  </span>
                  {s.memo && <span style={{ fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>{s.memo}</span>}
                </span>
              }
              right={
                <span className="row-fields">
                  <span className="mono" style={{ color: "var(--text-3)" }}>{dayjs(s.takenAt).format("MM-DD HH:mm")}</span>
                  <ConfirmAction title="删除该数据点？" okText="删除" cancelText="取消" okButtonProps={{ danger: true }} onConfirm={() => onDeleteSample(s.id)}>
                    <Button variant="icon" ariaLabel="删除数据点" className="is-danger" icon={<LucideTrash2 />} />
                  </ConfirmAction>
                </span>
              }
            />
          ))}
      </div>
    </div>
  );
}

import {readLocal,writeLocal} from "../components/workbench/context";
import { QueryError } from "../components/ui/query-error";
import { useFeedback, WorkspaceDialog } from "@/components/ui/overlays";
import { DateField, TextInput, NumberInput } from "@/components/ui/fields";
import { Combobox } from "@/components/ui/combobox";
import { useWorkspaceForm, useFieldValue, WorkspaceForm, FormField } from "@/components/ui/form";
import { Segmented } from "@/components/ui/index";
import { lazy, Suspense, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LucideUpload, LucideChevronLeft, LucideChevronRight } from "lucide-react";
import { LEDGER_CATEGORY_EMOJI, localDay, localMonth, shiftMonth } from "@lifeos/shared";
import dayjs from "dayjs";
import { api } from "../lib/api";
import { yuan } from "../lib/format";
import type { LedgerEntry, LedgerSummary, Project } from "../lib/types";
import { Button, CatList, EmptyState, Fields, Field, Loading, Panel } from "../components/ui";
import {EntryTable} from "../components/ledger/EntryTable";
import { PageHead } from "../components/layout/PageHead";

interface EntryFormValues {
  kind: "expense" | "income";
  amount: number;
  category: string;
  day: dayjs.Dayjs;
  memo?: string;
  projectId?: number | null;
}

const TrendBars=lazy(()=>import("../components/ledger/TrendBars"));

export function LedgerPage() {
  const { message } = useFeedback();
  const qc = useQueryClient();
  const [lastImport,stamp]=useState(()=>readLocal<string>("qianji.import",""))
  const [month, setMonth] = useState(localMonth());
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<LedgerEntry | null>(null);
  const [projectFilter, setProjectFilter] = useState<string | undefined>();
  const form = useWorkspaceForm<EntryFormValues>();

  const fileRef = useRef<HTMLInputElement>(null);

  const entries = useQuery({
    queryKey: ["ledger", month, projectFilter],
    queryFn: () =>
      api.get<LedgerEntry[]>(
        `/ledger?month=${month}${projectFilter ? `&projectId=${encodeURIComponent(projectFilter)}` : ""}`,
      ),
  });
  const summary = useQuery({
    queryKey: ["ledger-summary", month],
    queryFn: () => api.get<LedgerSummary>(`/ledger/summary?month=${month}`),
  });
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<Project[]>("/projects") });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["ledger"] });
    void qc.invalidateQueries({ queryKey: ["ledger-summary"] });
    void qc.invalidateQueries({ queryKey: ["project-detail"] });
    void qc.invalidateQueries({ queryKey: ["overview"] });
    void qc.invalidateQueries({ queryKey: ["projects"] });
  };

  const createEntry = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post("/ledger", body),
    onSuccess: () => {
      invalidate();
      setCreating(false);
      void message.success("已记一笔");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const updateEntry = useMutation({
    mutationFn: ({ id, body }: { id: number; body: Record<string, unknown> }) => api.patch(`/ledger/${id}`, body),
    onSuccess: () => {
      invalidate();
      setEditing(null);
      void message.success("已保存");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const removeEntry = useMutation({
    mutationFn: (id: number) => api.del(`/ledger/${id}`),
    onSuccess: () => {
      invalidate();
      void message.success("已删除");
    },
  });
  const importCsv = useMutation({
    mutationFn: (csv: string) => api.post<{ imported: number; updated: number; skipped: number }>("/ledger/import", { csv }),
    onSuccess: (result) => {
      invalidate();
      if(result.imported+result.updated>0){const now=localDay();writeLocal("qianji.import",now);stamp(now)}
      void message.success(`导入 ${result.imported} 笔，更新 ${result.updated} 笔，跳过 ${result.skipped} 笔`);
    },
    onError: (e: Error) => void message.error(e.message),
  });

  const exportMonth = async () => {
    const file = await api.get<{ csv: string }>(`/ledger/export?month=${month}`);
    const blob = new Blob([file.csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `lifeos-ledger-${month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const onPickCsv = async (file: File | undefined) => {
    if (!file) return;
    const csv = await file.text();
    importCsv.mutate(csv);
  };

  const kind = useFieldValue("kind", form) ?? "expense";
  const categoryOptions = useMemo(() => {
    const list = summary.data?.categories[kind] ?? [];
    return list.map((c) => ({ value: c, label: `${LEDGER_CATEGORY_EMOJI[c] ?? "📦"} ${c}` }));
  }, [summary.data, kind]);

  const submitForm = async () => {
    const values = await form.validateFields().catch(() => null);
    if (!values) return;
    const body = {
      kind: values.kind,
      amount: values.amount,
      category: values.category,
      day: values.day.format("YYYY-MM-DD"),
      memo: values.memo?.trim() || (editing ? null : undefined),
      projectId: values.projectId ?? null,
    };
    if (editing) updateEntry.mutate({ id: editing.id, body });
    else createEntry.mutate(body);
  };

  const openCreate = () => {
    setEditing(null);
    setCreating(true);
    form.setFieldsValue({
      kind: "expense",
      amount: undefined,
      category: undefined,
      day: dayjs(),
      memo: undefined,
      projectId: projectFilter && projectFilter !== "none" ? Number(projectFilter) : null,
    });
  };

  const openEdit = (e: LedgerEntry) => {
    setCreating(false);
    setEditing(e);
    form.setFieldsValue({
      kind: e.kind,
      amount: e.cents / 100,
      category: e.category,
      day: dayjs(e.spentOn),
      memo: e.memo ?? undefined,
      projectId: e.projectId ?? null,
    });
  };

  const rows = entries.data ?? [];
  const s = summary.data;

  return (
    <div>
      <PageHead
        title="记账" desc={lastImport?"本机最近导入钱迹 · "+lastImport:undefined}
        actions={
          <>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              hidden
              onChange={(e) => {
                void onPickCsv(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <Button variant="primary" icon={<LucideUpload/>} disabled={importCsv.isPending} onClick={() => fileRef.current?.click()}>
              导入钱迹
            </Button>
            <Button variant="ghost" onClick={() => void exportMonth()}>导出本月</Button>
            <div className="seg-ctl" style={{ alignItems: "center" }}>
              <button type="button" onClick={() => setMonth((m) => shiftMonth(m, -1))} aria-label="上一月">
                <LucideChevronLeft style={{ fontSize: 11 }} />
              </button>
              <span className="mono" style={{ padding: "6px 10px", fontSize: "var(--fs-base)", color: "var(--text)" }}>
                {month.replace("-", " / ")}
              </span>
              <button
                type="button"
                onClick={() => setMonth((m) => shiftMonth(m, 1))}
                disabled={month >= localMonth()}
                aria-label="下一月"
                style={{ opacity: month >= localMonth() ? 0.4 : 1 }}
              >
                <LucideChevronRight style={{ fontSize: 11 }} />
              </button>
            </div>
            <Button variant="ghost" onClick={openCreate}>记一笔</Button>
          </>
        }
      />

      {summary.isError && !summary.data ? <QueryError retry={() => summary.refetch()} /> : entries.isError && !entries.data ? <QueryError retry={() => entries.refetch()} /> : summary.isLoading || entries.isLoading ? (
        <Loading label="LOADING LEDGER" />
      ) : (
        <>
          <div style={{ marginTop: 18 }}>
            <Panel no="01" title="本月概览" count={month}>
              <Fields>
                <Field label="收入" value={`¥${yuan(s?.incomeYuan ?? 0)}`} />
                <Field label="支出" value={`¥${yuan(s?.expenseYuan ?? 0)}`} />
                <Field
                  label="结余"
                  value={`¥${yuan(s?.balanceYuan ?? 0)}`}
                  tone={(s?.balanceYuan ?? 0) >= 0 ? "green" : "orange"}
                />
              </Fields>
            </Panel>
          </div>

          <div className="cols cols--equal">
            <Panel no="02" title="支出分类" count={`${(s?.byCategory ?? []).length} 类`}>
              {(s?.byCategory ?? []).length === 0 ? (
                <EmptyState code="NO EXPENSE">本月还没有支出记录</EmptyState>
              ) : (
                <CatList
                  items={(s?.byCategory ?? []).slice(0, 8).map((c) => ({
                    name: c.category,
                    amount: `¥${yuan(c.yuan)}`,
                    percent: c.share * 100,
                  }))}
                />
              )}
            </Panel>

            <Panel no="03" title="近 6 个月趋势">
              <div className="panel-body-pad">
                <div style={{ display: "flex", gap: 16, marginBottom: 10, fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
                  <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <i style={{ width: 9, height: 9, background: "var(--blue)", display: "inline-block" }} />
                    收入
                  </span>
                  <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <i style={{ width: 9, height: 9, background: "var(--text-3)", display: "inline-block" }} />
                    支出
                  </span>
                </div>
                <Suspense fallback={<div className="h-36"><Loading /></div>}><TrendBars trend={s?.trend ?? []} /></Suspense>
              </div>
            </Panel>
          </div>

          <div className="filter-bar">
            <Combobox
              allowClear
              aria-label="按项目筛选"
              placeholder="按项目筛选"
              style={{ minWidth: 160 }}
              value={projectFilter}
              onChange={setProjectFilter}
              options={[
                { label: "未挂项目", value: "none" },
                ...(projects.data ?? []).map((p) => ({ label: p.name, value: String(p.id) })),
              ]}
            />
            <span className="mono" style={{ marginLeft: "auto", fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
              {rows.length} 笔
            </span>
          </div>

          <Panel no="04" title="流水明细" count={`${rows.length} 笔`}>
            {rows.length === 0 ? (
              <EmptyState code="NO ENTRIES">本月暂无记录</EmptyState>
            ) : (
              <EntryTable rows={rows} edit={openEdit} remove={id=>removeEntry.mutate(id)}/>
            )}
          </Panel>
        </>
      )}

      <WorkspaceDialog
        title={editing ? "编辑这笔记录" : "记一笔"}
        open={creating || Boolean(editing)}
        onCancel={() => {
          setCreating(false);
          setEditing(null);
        }}
        onOk={() => void submitForm()}
        okText="保存"
        cancelText="取消"
        confirmLoading={createEntry.isPending || updateEntry.isPending}
      >
        <WorkspaceForm form={form}>
          <FormField name="kind" label="类型" initialValue="expense">
            <Segmented
              options={[
                { label: "支出", value: "expense" },
                { label: "收入", value: "income" },
              ]}
            />
          </FormField>
          <div className="grid grid-cols-2 gap-x-3">
            <FormField name="amount" label="金额（元）" rules={[{ required: true, message: "请输入金额" }]}>
              <NumberInput min={0.01} max={9999999} step={0.5} style={{ width: "100%" }} placeholder="0.00" />
            </FormField>
            <FormField name="day" label="日期" initialValue={dayjs()} rules={[{ required: true }]}>
              <DateField style={{ width: "100%" }} allowClear={false} />
            </FormField>
          </div>
          <FormField name="category" label="分类" rules={[{ required: true, message: "请选择分类" }]}>
            <Combobox options={categoryOptions} placeholder="选择分类" showSearch />
          </FormField>
          <FormField name="projectId" label="所属项目（可选）">
            <Combobox
              allowClear
              placeholder="挂到某个项目下，用于按项目看收支"
              options={(projects.data ?? []).map((p) => ({ label: p.name, value: p.id }))}
            />
          </FormField>
          <FormField name="memo" label="备注">
            <TextInput placeholder="和谁、买了什么（可选）" maxLength={200} />
          </FormField>
        </WorkspaceForm>
      </WorkspaceDialog>
    </div>
  );
}

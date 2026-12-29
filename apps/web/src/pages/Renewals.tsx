import { QueryError } from "../components/ui/query-error";
import { useFeedback, WorkspaceDialog, ConfirmAction } from "@/components/ui/overlays";
import { TextInput, NumberInput } from "@/components/ui/fields";
import { Combobox } from "@/components/ui/combobox";
import { useWorkspaceForm, WorkspaceForm, FormField, useFieldValue } from "@/components/ui/form";
import { RenewalWebhook } from "../components/RenewalWebhook";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LucideCheck, LucideTrash2, LucidePencil } from "lucide-react";
import { api } from "../lib/api";
import type { Renewal, RenewalCategory } from "../lib/types";
import { Button, Chip, EmptyState, Loading, Notice, Panel, Row } from "../components/ui";
import { useStagger } from "../components/motion/Reveal";
import { byDate, useDateSort } from "../components/DateSort";
import { PageHead } from "../components/layout/PageHead";

const CATEGORY_OPTIONS: Array<{ value: RenewalCategory; label: string }> = [
  { value: "domain", label: "域名" },
  { value: "cert", label: "证书" },
  { value: "subscription", label: "订阅" },
  { value: "contract", label: "合同" },
  { value: "account", label: "开发者账号" },
  { value: "other", label: "其他" },
];

interface RenewalFormValues {
  name: string;
  category: RenewalCategory;
  dueDay: string;
  remindDaysBefore: number;
  cycleDays?: number | null;
  calendarPeriod?: "month" | "year" | null;
  note?: string;
}

export function RenewalsPage() {
  const { message } = useFeedback();
  const sort = useDateSort("Renewals");
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Renewal | null>(null);
  const [creating, setCreating] = useState(false);
  const [historyOpen,setHistoryOpen]=useState(false);
  const form = useWorkspaceForm<RenewalFormValues>();
  const list = useStagger<HTMLDivElement>();

  const renewals = useQuery({ queryKey: ["renewals"], queryFn: () => api.get<Renewal[]>("/renewals") });
  const history=useQuery({queryKey:["renewals","history"],enabled:historyOpen,
    queryFn:()=>api.get<{id:number;name:string;dueDay:string;completedAt:string}[]>("/renewals/history")});
  const period=useFieldValue("calendarPeriod",form);
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["renewals"] });
    void qc.invalidateQueries({ queryKey: ["overview"] });
  };

  const create = useMutation({
    mutationFn: (body: RenewalFormValues) => api.post("/renewals", {...body,calendarPeriod:body.calendarPeriod||undefined}),
    onSuccess: () => {
      invalidate();
      setCreating(false);
      void message.success("已加入到期提醒");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: number; body: Partial<RenewalFormValues> }) => api.patch(`/renewals/${id}`, body),
    onSuccess: () => {
      invalidate();
      setEditing(null);
      void message.success("已保存");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const renewed = useMutation({
    mutationFn: (row:Renewal) => api.post<{ ok: boolean; rolled: boolean; dueDay?: string }>(`/renewals/${row.id}/renewed`,{expectedDay:row.dueDay}),
    onSuccess: (r) => {
      invalidate();
      void message.success(r.rolled ? `已顺延到 ${r.dueDay}` : "已处理，可在办理历史中恢复");
    },
    onError:(e:Error)=>{invalidate();void message.error(e.message)},
  });
  const reopen=useMutation({mutationFn:(id:number)=>api.post(`/renewals/${id}/reopen`),
    onSuccess:()=>{invalidate();void message.success("已恢复到期提醒")},
    onError:(e:Error)=>void message.error(e.message)});
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/renewals/${id}`),
    onSuccess: () => {
      invalidate();
      void message.success("已删除");
    },
  });

  const openEditor = (r: Renewal | null) => {
    if (r) {
      setEditing(r);
      form.setFieldsValue({
        name: r.name,
        category: r.category,
        dueDay: r.dueDay,
        remindDaysBefore: r.remindDaysBefore,
        cycleDays: r.cycleDays ?? undefined,
        calendarPeriod:r.calendarPeriod??null,
        note: r.note ?? undefined,
      });
    } else {
      setCreating(true);
      form.setFieldsValue({ name: "", category: "subscription", dueDay: "", remindDaysBefore: 30, cycleDays: undefined, calendarPeriod:null,note: undefined });
    }
  };

  const submit = async () => {
    const values = await form.validateFields().catch(() => null);
    if (!values) return;
    if (editing) update.mutate({ id: editing.id, body: {...values,calendarPeriod:values.calendarPeriod||null,cycleDays:values.cycleDays??null} });
    else create.mutate(values);
  };

  const rows = renewals.data ?? [];
  const urgent = rows.filter((r) => r.overdue || (r.expiring && r.daysLeft <= 7));
  const expiringCount = rows.filter((r) => r.expiring || r.overdue).length;
  const top = urgent[0];

  return (
    <div>
      <PageHead
        title="到期提醒"
        actions={<>{sort.control}<RenewalWebhook /><Button variant="primary" onClick={() => openEditor(null)}>新增到期项</Button></>}
      />

      {/* 通知菱形：只给真正紧急的 */}
      {top && (
        <div style={{ marginTop: 18 }}>
          <Notice
            title={`${top.name} ${top.overdue ? `已逾期 ${Math.abs(top.daysLeft)} 天` : `${top.daysLeft} 天后到期`}`}
            sub="逾期可能导致服务中断或资源被释放"
            right={top.overdue ? "OVERDUE" : `T-${top.daysLeft}d`}
          />
        </div>
      )}

      <div style={{ marginTop: 14 }}>
        <Panel no="01" title="到期项" count={`${rows.length} 项${expiringCount ? ` · ${expiringCount} 需处理` : ""}`}>
          {renewals.isError && !renewals.data ? <QueryError retry={() => renewals.refetch()} /> : renewals.isLoading ? (
            <Loading label="LOADING RENEWALS" />
          ) : rows.length === 0 ? (
            <EmptyState code="NO RENEWALS">还没有到期项，把域名和订阅加进来吧</EmptyState>
          ) : (
            <div ref={list.ref} className={list.className}>
              {byDate(rows, sort.order).map((r) => (
                <Row
                  key={r.id}
                  title={r.name}
                  sub={`${r.dueDay} · ${r.calendarPeriod==="month"?"每月":r.calendarPeriod==="year"?"每年":r.cycleDays ? `每 ${r.cycleDays} 天续费后顺延` : "一次性"} · 提前 ${r.remindDaysBefore} 天提醒${
                    r.note ? ` · ${r.note}` : ""
                  }`}
                  tone={r.overdue || r.expiring ? "orange" : "default"}
                  right={
                    <span className="row-fields">
                      <Chip>{r.category_label}</Chip>
                      {r.cycleDays && <Chip>每 {r.cycleDays} 天</Chip>}
                      <Chip tone={r.overdue ? "red" : r.expiring ? "orange" : "default"}>
                        {r.overdue ? `逾期 ${Math.abs(r.daysLeft)} 天` : `剩 ${r.daysLeft} 天`}
                      </Chip>
                      <Button
                        variant="ghost"
                        disabled={renewed.isPending}
                        onClick={() => renewed.mutate(r)}
                        icon={<LucideCheck style={{ fontSize: 11 }} />}
                      >
                        {r.cycleDays||r.calendarPeriod ? "已续费，顺延" : "已处理"}
                      </Button>
                      <Button variant="icon" ariaLabel="编辑" onClick={() => openEditor(r)} icon={<LucidePencil />} />
                      <ConfirmAction
                        title="删除这条提醒？"
                        okText="删除"
                        cancelText="取消"
                        okButtonProps={{ danger: true }}
                        onConfirm={() => remove.mutate(r.id)}
                      >
                        <Button variant="icon" ariaLabel="删除" className="is-danger" icon={<LucideTrash2 />} />
                      </ConfirmAction>
                    </span>
                  }
                />
              ))}
            </div>
          )}
        </Panel>
      </div>
      <details className="panel panel-body-pad my-3" onToggle={e=>setHistoryOpen(e.currentTarget.open)}>
        <summary>办理历史</summary>
        {historyOpen&&(history.isError?<QueryError retry={history.refetch}/>:!history.data?<Loading label="读取办理历史…"/>:
          !history.data.length?<p>暂无已处理的事项。</p>:<div className="max-h-72 overflow-auto">
            {history.data.map(item=><Row key={item.id} title={item.name}
              sub={`原到期日 ${item.dueDay} · 处理于 ${new Date(item.completedAt).toLocaleString()}`}
              right={<Button size="sm" disabled={reopen.isPending} onClick={()=>reopen.mutate(item.id)}>撤销处理</Button>}/>)}
          </div>)}
      </details>

      <WorkspaceDialog
        title={editing ? "编辑到期项" : "新增到期项"}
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
          <div className="grid grid-cols-[1fr_140px] gap-x-3">
            <FormField name="name" label="名称" rules={[{ required: true, message: "名称不能为空" }]}>
              <TextInput placeholder="比如：lifeos.dev 域名" maxLength={120} />
            </FormField>
            <FormField name="category" label="类型">
              <Combobox options={CATEGORY_OPTIONS} />
            </FormField>
          </div>
          <div className="grid grid-cols-3 gap-x-3">
            <FormField name="dueDay" label="到期日" rules={[{ required: true, message: "填 YYYY-MM-DD" }]}>
              <TextInput placeholder="2027-03-01" maxLength={10} />
            </FormField>
            <FormField name="remindDaysBefore" label="提前几天提醒" initialValue={30}>
              <NumberInput min={1} max={365} style={{ width: "100%" }} />
            </FormField>
            <FormField name="calendarPeriod" label="自然周期">
              <select className="w-full" value={period??""}><option value="">无自然周期</option><option value="month">每月</option><option value="year">每年</option></select>
            </FormField>
            {!period&&<FormField name="cycleDays" label="固定天数（可选）" tooltip="留空表示一次性">
              <NumberInput min={1} max={3650} style={{ width: "100%" }} placeholder="365" />
            </FormField>}
          </div>
          <FormField name="note" label="备注">
            <TextInput placeholder="续费渠道、金额…（可选）" maxLength={500} />
          </FormField>
        </WorkspaceForm>
      </WorkspaceDialog>
    </div>
  );
}

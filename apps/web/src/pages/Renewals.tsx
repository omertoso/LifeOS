import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Form, Input, InputNumber, Modal, Popconfirm, Select } from "antd";
import { CheckOutlined, DeleteOutlined, EditOutlined } from "@ant-design/icons";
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
  cycleDays?: number;
  note?: string;
}

export function RenewalsPage() {
  const { message } = App.useApp();
  const sort = useDateSort("Renewals");
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Renewal | null>(null);
  const [creating, setCreating] = useState(false);
  const [form] = Form.useForm<RenewalFormValues>();
  const list = useStagger<HTMLDivElement>();

  const renewals = useQuery({ queryKey: ["renewals"], queryFn: () => api.get<Renewal[]>("/renewals") });
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["renewals"] });
    void qc.invalidateQueries({ queryKey: ["overview"] });
  };

  const create = useMutation({
    mutationFn: (body: RenewalFormValues) => api.post("/renewals", body),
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
    mutationFn: (id: number) => api.post<{ ok: boolean; rolled: boolean; dueDay?: string }>(`/renewals/${id}/renewed`),
    onSuccess: (r) => {
      invalidate();
      void message.success(r.rolled ? `已顺延到 ${r.dueDay}` : "已完成，一次性项已归档删除");
    },
  });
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
        note: r.note ?? undefined,
      });
    } else {
      setCreating(true);
      form.setFieldsValue({ name: "", category: "subscription", dueDay: "", remindDaysBefore: 30, cycleDays: undefined, note: undefined });
    }
  };

  const submit = async () => {
    const values = await form.validateFields();
    if (editing) update.mutate({ id: editing.id, body: values });
    else create.mutate(values);
  };

  const rows = renewals.data ?? [];
  const urgent = rows.filter((r) => r.overdue || (r.expiring && r.daysLeft <= 7));
  const expiringCount = rows.filter((r) => r.expiring || r.overdue).length;
  const top = urgent[0];

  return (
    <div>
      <PageHead
        eyebrow="RENEWALS"
        title="到期提醒"
        desc="域名、证书、订阅、合同的续费日都收在这里"
        actions={<>{sort.control}<Button variant="primary" onClick={() => openEditor(null)}>新增到期项</Button></>}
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
          {renewals.isLoading ? (
            <Loading label="LOADING RENEWALS" />
          ) : rows.length === 0 ? (
            <EmptyState code="NO RENEWALS">还没有到期项，把域名和订阅加进来吧</EmptyState>
          ) : (
            <div ref={list.ref} className={list.className}>
              {byDate(rows, sort.order).map((r) => (
                <Row
                  key={r.id}
                  title={r.name}
                  sub={`${r.dueDay} · ${r.cycleDays ? `每 ${r.cycleDays} 天续费后顺延` : "一次性"} · 提前 ${r.remindDaysBefore} 天提醒${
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
                        onClick={() => renewed.mutate(r.id)}
                        icon={<CheckOutlined style={{ fontSize: 11 }} />}
                      >
                        {r.cycleDays ? "已续费，顺延" : "已处理"}
                      </Button>
                      <Button variant="icon" ariaLabel="编辑" onClick={() => openEditor(r)} icon={<EditOutlined />} />
                      <Popconfirm
                        title="删除这条提醒？"
                        okText="删除"
                        cancelText="取消"
                        okButtonProps={{ danger: true }}
                        onConfirm={() => remove.mutate(r.id)}
                      >
                        <Button variant="icon" ariaLabel="删除" className="is-danger" icon={<DeleteOutlined />} />
                      </Popconfirm>
                    </span>
                  }
                />
              ))}
            </div>
          )}
        </Panel>
      </div>

      <Modal
        title={editing ? "编辑到期项" : "新增到期项"}
        open={creating || Boolean(editing)}
        onCancel={() => {
          setCreating(false);
          setEditing(null);
        }}
        onOk={() => void submit()}
        okText={editing ? "保存" : "创建"}
        cancelText="取消"
        destroyOnHidden
        confirmLoading={create.isPending || update.isPending}
      >
        <Form form={form} layout="vertical">
          <div className="grid grid-cols-[1fr_140px] gap-x-3">
            <Form.Item name="name" label="名称" rules={[{ required: true, message: "名称不能为空" }]}>
              <Input placeholder="比如：lifeos.dev 域名" maxLength={120} />
            </Form.Item>
            <Form.Item name="category" label="类型">
              <Select options={CATEGORY_OPTIONS} />
            </Form.Item>
          </div>
          <div className="grid grid-cols-3 gap-x-3">
            <Form.Item name="dueDay" label="到期日" rules={[{ required: true, message: "填 YYYY-MM-DD" }]}>
              <Input placeholder="2027-03-01" maxLength={10} />
            </Form.Item>
            <Form.Item name="remindDaysBefore" label="提前几天提醒" initialValue={30}>
              <InputNumber min={1} max={365} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item name="cycleDays" label="周期天数（可选）" tooltip="填了就是周期项：续费后自动顺延">
              <InputNumber min={1} max={3650} style={{ width: "100%" }} placeholder="365" />
            </Form.Item>
          </div>
          <Form.Item name="note" label="备注">
            <Input placeholder="续费渠道、金额…（可选）" maxLength={500} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}

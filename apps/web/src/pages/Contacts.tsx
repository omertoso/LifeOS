import { QueryError } from "../components/ui/query-error";
import { useFeedback, WorkspaceDialog, Sheet, ConfirmAction } from "@/components/ui/overlays";
import { DateField, TextInput, Textarea, NumberInput } from "@/components/ui/fields";
import { Combobox } from "@/components/ui/combobox";
import { useWorkspaceForm, WorkspaceForm, FormField } from "@/components/ui/form";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LucideTrash2, LucidePencil, LucidePin } from "lucide-react";
import { CONTACT_RELATIONS, INTERACTION_KINDS, INTERACTION_KIND_EMOJI } from "@lifeos/shared";
import dayjs from "dayjs";
import { api } from "../lib/api";
import type { Contact, ContactDetail, ContactInteraction, ContactReminders } from "../lib/types";
import { Button, Chip, EmptyState, KV, Loading, Panel, Row } from "../components/ui";
import { useStagger } from "../components/motion/Reveal";
import { PageHead } from "../components/layout/PageHead";
import { EntityLinks } from "../components/EntityLinks";
import { useNavigate, useSearchParams } from "react-router-dom";

interface ContactFormValues {
  name: string;
  relation: string;
  phone?: string;
  email?: string;
  wechat?: string;
  birthday?: dayjs.Dayjs | null;
  contactFreqDays?: number | null;
  note?: string;
  pinned?: boolean;
}

interface InteractionFormValues {
  day: dayjs.Dayjs;
  kind: string;
  summary?: string;
}

const RELATION_TONE: Record<string, "red" | "green" | "blue" | "orange" | "default"> = {
  家人: "red",
  朋友: "green",
  同事: "blue",
  客户: "orange",
  其他: "default",
};

/** 生日只显示月日（1900 年视为不关心出生年） */
function birthdayLabel(birthday: string): string {
  const [y, m, d] = birthday.split("-");
  return y === "1900" ? `${Number(m)}月${Number(d)}日` : `${y}-${m}-${d}`;
}

export function ContactsPage() {
  const { message } = useFeedback();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [filter, setFilter] = useState<string>("all");
  const [editing, setEditing] = useState<Contact | null>(null);
  const [creating, setCreating] = useState(false);
  const [detailId, setDetailId] = useState<number | null>(null);
  const form = useWorkspaceForm<ContactFormValues>();
  const interactionForm = useWorkspaceForm<InteractionFormValues>();
  const grid = useStagger<HTMLDivElement>();

  const contacts = useQuery({
    queryKey: ["contacts", filter],
    queryFn: () => api.get<Contact[]>(`/contacts${filter !== "all" ? `?relation=${encodeURIComponent(filter)}` : ""}`),
  });
  const reminders = useQuery({ queryKey: ["contact-reminders"], queryFn: () => api.get<ContactReminders>("/contacts/reminders") });
  const detail = useQuery({
    queryKey: ["contact-detail", detailId],
    queryFn: () => api.get<ContactDetail>(`/contacts/${detailId}`),
    enabled: detailId != null,
  });

  useEffect(() => {
    const contact = searchParams.get("contact");
    if (!contact || !contacts.isSuccess) return;
    setDetailId(Number(contact));
    const next = new URLSearchParams(searchParams);
    next.delete("contact");
    setSearchParams(next, { replace: true });
  }, [contacts.isSuccess, searchParams, setSearchParams]);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["contacts"] });
    void qc.invalidateQueries({ queryKey: ["contact-reminders"] });
    void qc.invalidateQueries({ queryKey: ["contact-detail"] });
    void qc.invalidateQueries({ queryKey: ["search"] });
    void qc.invalidateQueries({ queryKey: ["overview"] });
  };

  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post("/contacts", body),
    onSuccess: () => {
      invalidate();
      setCreating(false);
      void message.success("联系人已添加");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: number; body: Record<string, unknown> }) => api.patch(`/contacts/${id}`, body),
    onSuccess: () => {
      invalidate();
      setEditing(null);
      void message.success("已保存");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/contacts/${id}`),
    onSuccess: () => {
      invalidate();
      setDetailId(null);
      void message.success("已删除（互动记录一并删除）");
    },
  });
  const pin = useMutation({
    mutationFn: (c: Contact) => api.patch(`/contacts/${c.id}`, { pinned: !c.pinned }),
    onSuccess: invalidate,
  });
  const addInteraction = useMutation({
    mutationFn: ({ id, body }: { id: number; body: Record<string, unknown> }) => api.post(`/contacts/${id}/interactions`, body),
    onSuccess: () => {
      invalidate();
      interactionForm.resetFields();
      void message.success("已记一次互动");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const removeInteraction = useMutation({
    mutationFn: ({ id, iid }: { id: number; iid: number }) => api.del(`/contacts/${id}/interactions/${iid}`),
    onSuccess: invalidate,
  });
  const createFollowUp = useMutation({
    mutationFn: ({ id, title }: { id: number; title: string }) => api.post<{ id: number }>(`/contacts/${id}/follow-up`, { title }),
    onSuccess: (task) => {
      invalidate();
      setDetailId(null);
      void message.success("已转成任务，并保留联系人关联");
      navigate(`/tasks?focusTask=${task.id}`);
    },
    onError: (e: Error) => void message.error(e.message),
  });

  const openEditor = (c: Contact | null) => {
    if (c) {
      setEditing(c);
      form.setFieldsValue({
        name: c.name,
        relation: c.relation,
        phone: c.phone ?? undefined,
        email: c.email ?? undefined,
        wechat: c.wechat ?? undefined,
        birthday: c.birthday ? dayjs(c.birthday) : null,
        contactFreqDays: c.contactFreqDays,
        note: c.note ?? undefined,
        pinned: c.pinned,
      });
    } else {
      setEditing(null);
      setCreating(true);
      form.setFieldsValue({
        name: "",
        relation: "朋友",
        phone: undefined,
        email: undefined,
        wechat: undefined,
        birthday: null,
        contactFreqDays: null,
        note: undefined,
        pinned: false,
      });
    }
  };

  const submit = async () => {
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    const body = {
      name: v.name,
      relation: v.relation,
      phone: v.phone || null,
      email: v.email || null,
      wechat: v.wechat || null,
      birthday: v.birthday ? (v.birthday as dayjs.Dayjs).format("YYYY-MM-DD") : null,
      contactFreqDays: v.contactFreqDays ?? null,
      note: v.note || null,
      pinned: v.pinned ?? false,
    };
    if (editing) update.mutate({ id: editing.id, body });
    else create.mutate(body);
  };

  const submitInteraction = async () => {
    if (detailId == null) return;
    const v = await interactionForm.validateFields().catch(() => null);
    if (!v) return;
    addInteraction.mutate({
      id: detailId,
      body: {
        day: (v.day as dayjs.Dayjs).format("YYYY-MM-DD"),
        kind: v.kind,
        summary: v.summary || null,
      },
    });
  };

  const rows = contacts.data ?? [];
  const rem = reminders.data;

  return (
    <div>
      <PageHead
        title="联系人"
        actions={<Button variant="primary" onClick={() => openEditor(null)}>添加联系人</Button>}
      />

      {/* 提醒区：近期生日 + 逾期未联系 */}
      {rem && (rem.birthdays.length > 0 || rem.overdue.length > 0) && (
        <div className="cols cols--equal">
          <Panel no="01" title="近期生日" count={rem.birthdays.length}>
            {rem.birthdays.length === 0 ? (
              <EmptyState code="NO BIRTHDAY">未来 14 天没有生日</EmptyState>
            ) : (
              <div>
                {rem.birthdays.map((b) => (
                  <Row
                    key={b.id}
                    title={b.name}
                    sub={`${b.relation} · ${birthdayLabel(b.birthday)}`}
                    right={<Chip tone={b.daysLeft <= 3 ? "red" : "orange"}>{b.daysLeft === 0 ? "今天" : `T-${b.daysLeft}d`}</Chip>}
                    tone="orange"
                    onClick={() => setDetailId(b.id)}
                  />
                ))}
              </div>
            )}
          </Panel>

          <Panel no="02" title="该主动联系了" count={rem.overdue.length}>
            {rem.overdue.length === 0 ? (
              <EmptyState code="ON PACE">联系节奏都还正常</EmptyState>
            ) : (
              <div>
                {rem.overdue.slice(0, 6).map((o) => (
                  <Row
                    key={o.id}
                    title={o.name}
                    sub={o.daysSinceContact == null ? "从未联系" : `${o.daysSinceContact} 天没联系 · 期望每 ${o.freqDays} 天`}
                    right={<Chip tone="orange">逾期</Chip>}
                    tone="orange"
                    onClick={() => setDetailId(o.id)}
                  />
                ))}
              </div>
            )}
          </Panel>
        </div>
      )}

      <div className="filter-bar">
        <div className="seg-ctl">
          <button type="button" className={filter === "all" ? "on" : undefined} onClick={() => setFilter("all")}>
            全部
          </button>
          {CONTACT_RELATIONS.map((r) => (
            <button key={r} type="button" className={filter === r ? "on" : undefined} onClick={() => setFilter(r)}>
              {r}
            </button>
          ))}
        </div>
        <span className="mono" style={{ marginLeft: "auto", fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
          {rows.length} 人
        </span>
      </div>

      {contacts.isError && !contacts.data ? <QueryError retry={() => contacts.refetch()} /> : contacts.isLoading ? (
        <Loading label="LOADING CONTACTS" />
      ) : rows.length === 0 ? (
        <div className="panel" style={{ marginTop: 14 }}>
          <EmptyState code="NO CONTACTS">还没有联系人，先把重要的人记进来</EmptyState>
        </div>
      ) : (
        <div ref={grid.ref} className={`card-grid ${grid.className}`}>
          {rows.map((c) => (
            <article className="card" key={c.id}>
              <div className="card-head">
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <h3 className="card-title">{c.name}</h3>
                    <Chip tone={RELATION_TONE[c.relation] ?? "default"}>{c.relation}</Chip>
                    {c.daysToBirthday != null && c.daysToBirthday <= 14 && (
                      <Chip tone="red">{c.daysToBirthday === 0 ? "今天生日" : `T-${c.daysToBirthday}d 生日`}</Chip>
                    )}
                  </div>
                  <div className="card-meta">
                    {c.phone && <span>{c.phone}</span>}
                    {c.wechat && <span>微信 {c.wechat}</span>}
                    {c.email && <span>{c.email}</span>}
                    {!c.phone && !c.wechat && !c.email && <span>还没填联系方式</span>}
                  </div>
                </div>
                <div className="card-actions">
                  <Button
                    variant="icon"
                    ariaLabel="置顶"
                    onClick={() => pin.mutate(c)}
                    icon={c.pinned ? <LucidePin fill="currentColor" style={{ color: "var(--yellow-ink)" }} /> : <LucidePin />}
                  />
                  <Button variant="icon" ariaLabel="编辑" onClick={() => openEditor(c)} icon={<LucidePencil />} />
                  <ConfirmAction
                    title="删除这个联系人？"
                    description="所有互动记录会一并删除。"
                    okText="删除"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => remove.mutate(c.id)}
                  >
                    <Button variant="icon" ariaLabel="删除" className="is-danger" icon={<LucideTrash2 />} />
                  </ConfirmAction>
                </div>
              </div>

              <div className="card-foot">
                <span>
                  最近联系 <b>{c.lastContactDay ? `${c.daysSinceContact} 天前` : "—"}</b>
                </span>
                <span>
                  互动 <b>{c.interactionCount}</b> 次
                </span>
                {c.contactFreqDays != null && <span>期望每 {c.contactFreqDays} 天</span>}
                {c.overdueContact && <Chip tone="orange">该联系了</Chip>}
                <Button variant="ghost" className="ml-auto" onClick={() => setDetailId(c.id)}>
                  互动记录
                </Button>
              </div>

              {c.note && (
                <div
                  style={{
                    marginTop: 10,
                    fontSize: "var(--fs-xs)",
                    color: "var(--text-3)",
                    display: "-webkit-box",
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: "vertical",
                    overflow: "hidden",
                  }}
                >
                  {c.note}
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      <WorkspaceDialog
        title={editing ? "编辑联系人" : "添加联系人"}
        open={creating || Boolean(editing)}
        onCancel={() => {
          setCreating(false);
          setEditing(null);
        }}
        onOk={() => void submit()}
        okText={editing ? "保存" : "添加"}
        cancelText="取消"
        confirmLoading={create.isPending || update.isPending}
      >
        <WorkspaceForm form={form}>
          <div className="grid grid-cols-[1fr_120px] gap-x-3">
            <FormField name="name" label="姓名 / 称呼" rules={[{ required: true, message: "姓名不能为空" }]}>
              <TextInput placeholder="怎么称呼对方" maxLength={60} />
            </FormField>
            <FormField name="relation" label="关系">
              <Combobox options={CONTACT_RELATIONS.map((r) => ({ value: r, label: r }))} />
            </FormField>
          </div>
          <div className="grid grid-cols-3 gap-x-3">
            <FormField name="phone" label="电话">
              <TextInput placeholder="可选" maxLength={40} />
            </FormField>
            <FormField name="wechat" label="微信">
              <TextInput placeholder="可选" maxLength={60} />
            </FormField>
            <FormField name="email" label="邮箱">
              <TextInput placeholder="可选" maxLength={120} />
            </FormField>
          </div>
          <div className="grid grid-cols-2 gap-x-3">
            <FormField name="birthday" label="生日（提醒用）">
              <DateField style={{ width: "100%" }} placeholder="可选" />
            </FormField>
            <FormField name="contactFreqDays" label="期望联系频率（天）">
              <NumberInput min={1} max={3650} style={{ width: "100%" }} placeholder="30 = 每月一次" />
            </FormField>
          </div>
          <FormField name="note" label="备注">
            <Textarea rows={3} maxLength={1000} placeholder="TA 的喜好、忌口、家里几口人…（可选）" />
          </FormField>
        </WorkspaceForm>
      </WorkspaceDialog>

      <Sheet
        title={detail.data?.contact.name ?? "联系人"}
        placement="right"
        width={520}
        open={detailId != null}
        onClose={() => setDetailId(null)}
      >
        {detail.isError && !detail.data ? <QueryError retry={() => detail.refetch()} /> : detail.isLoading || !detail.data ? (
          <Loading label="LOADING" />
        ) : (
          <div>
            <div className="drawer-sec">
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
                <Chip tone={RELATION_TONE[detail.data.contact.relation] ?? "default"}>{detail.data.contact.relation}</Chip>
                {detail.data.contact.birthday && <Chip>生日 {birthdayLabel(detail.data.contact.birthday)}</Chip>}
                {detail.data.contact.contactFreqDays != null && (
                  <Chip>期望每 {detail.data.contact.contactFreqDays} 天联系</Chip>
                )}
              </div>
              {detail.data.contact.phone && <KV k="电话">{detail.data.contact.phone}</KV>}
              {detail.data.contact.wechat && <KV k="微信">{detail.data.contact.wechat}</KV>}
              {detail.data.contact.email && <KV k="邮箱">{detail.data.contact.email}</KV>}
              <KV k="最近联系">
                {detail.data.contact.lastContactDay
                  ? `${detail.data.contact.lastContactDay}（${detail.data.contact.daysSinceContact} 天前）`
                  : "还没有记录"}
              </KV>
              {detail.data.contact.note && (
                <div style={{ marginTop: 12, whiteSpace: "pre-wrap", fontSize: "var(--fs-base)", color: "var(--text-2)" }}>
                  {detail.data.contact.note}
                </div>
              )}
              <EntityLinks sourceType="contact" sourceId={detail.data.contact.id} />
            </div>

            <div className="drawer-sec">
              <h3 className="drawer-sec-title">记一次互动</h3>
              <WorkspaceForm form={interactionForm}>
                <div className="grid grid-cols-[140px_1fr] gap-x-3">
                  <FormField name="day" label="日期" initialValue={dayjs()} rules={[{ required: true }]} className="!mb-2">
                    <DateField style={{ width: "100%" }} allowClear={false} />
                  </FormField>
                  <FormField name="kind" label="方式" initialValue="微信" className="!mb-2">
                    <Combobox
                      options={INTERACTION_KINDS.map((k) => ({ value: k, label: `${INTERACTION_KIND_EMOJI[k] ?? ""} ${k}` }))}
                    />
                  </FormField>
                </div>
                <FormField name="summary" label="聊了什么 / 下次要做什么" className="!mb-2">
                  <Textarea rows={2} maxLength={1000} placeholder="可选" />
                </FormField>
                <Button variant="primary" onClick={() => void submitInteraction()} disabled={addInteraction.isPending}>
                  记上
                </Button>
              </WorkspaceForm>
            </div>

            <div className="drawer-sec">
              <h3 className="drawer-sec-title">互动记录（{detail.data.interactions.length}）</h3>
              {detail.data.interactions.length === 0 ? (
                <EmptyState code="NO INTERACTION">还没有互动记录，上面记一条吧</EmptyState>
              ) : (
                <div className="panel">
                  {detail.data.interactions.map((it: ContactInteraction) => (
                    <Row
                      key={it.id}
                      title={
                        <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span>{INTERACTION_KIND_EMOJI[it.kind] ?? "📝"}</span>
                          <span>{it.kind}</span>
                          <span className="mono" style={{ fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
                            {it.day}
                          </span>
                        </span>
                      }
                      sub={it.summary ?? undefined}
                      right={
                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          {it.summary?.trim() && (
                            <Button
                              size="sm"
                              onClick={() => detailId != null && createFollowUp.mutate({ id: detailId, title: it.summary!.trim() })}
                              disabled={createFollowUp.isPending}
                            >
                              转为任务
                            </Button>
                          )}
                          <ConfirmAction
                            title="删除这条互动记录？"
                            okText="删除"
                            cancelText="取消"
                            okButtonProps={{ danger: true }}
                            onConfirm={() => detailId != null && removeInteraction.mutate({ id: detailId, iid: it.id })}
                          >
                            <Button variant="icon" ariaLabel="删除" className="is-danger" icon={<LucideTrash2 />} />
                          </ConfirmAction>
                        </div>
                      }
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Sheet>
    </div>
  );
}

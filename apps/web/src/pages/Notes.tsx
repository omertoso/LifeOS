import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Input, Popconfirm } from "antd";
import { ArrowRightOutlined, DeleteOutlined, PushpinFilled, PushpinOutlined, SearchOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import type { Note } from "../lib/types";
import { Button, Chip, EmptyState, Loading, Panel } from "../components/ui";
import { useStagger } from "../components/motion/Reveal";
import { useDateSort } from "../components/DateSort";
import { PageHead } from "../components/layout/PageHead";
import { EntityLinks } from "../components/EntityLinks";

type View = "inbox" | "archive" | "all";

export function NotesPage() {
  const { message } = App.useApp();
  const sort = useDateSort("Notes");
  const qc = useQueryClient();
  const [view, setView] = useState<View>("inbox");
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [tag, setTag] = useState<string | undefined>();
  const [activeId, setActiveId] = useState<number | null>(null);
  const [draft, setDraft] = useState<{ title: string; tags: string; body: string }>({ title: "", tags: "", body: "" });
  const [creating, setCreating] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const list = useStagger<HTMLDivElement>();

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  const params = new URLSearchParams();
  if (view !== "all" && !searchParams.has("note")) params.set("view", view);
  if (debouncedQ) params.set("q", debouncedQ);
  if (sort.order !== "default") params.set("order", sort.order);
  if (tag) params.set("tag", tag);

  const notes = useQuery({
    queryKey: ["notes", view, debouncedQ, tag, searchParams.get("note"), sort.order],
    queryFn: () => api.get<Note[]>(`/notes?${params.toString()}`),
  });
  useEffect(() => {
    const requested = searchParams.get("note");
    if (!requested || !notes.isSuccess) return;
    const note = notes.data?.find((item) => item.id === Number(requested));
    if (note) {
      setView("all");
      setActiveId(note.id);
    } else {
      void message.error("找不到这篇笔记，可能已被删除");
    }
    const next = new URLSearchParams(searchParams);
    next.delete("note");
    setSearchParams(next, { replace: true });
  }, [notes.data, notes.isSuccess, searchParams, setSearchParams]);
  const tags = useQuery({ queryKey: ["note-tags"], queryFn: () => api.get<string[]>("/notes/tags") });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["notes"] });
    void qc.invalidateQueries({ queryKey: ["note-tags"] });
    void qc.invalidateQueries({ queryKey: ["overview"] });
    void qc.invalidateQueries({ queryKey: ["search"] });
  };

  const active = (notes.data ?? []).find((n) => n.id === activeId) ?? null;

  useEffect(() => {
    if (active) {
      setDraft({ title: active.title, tags: active.tags ?? "", body: active.body });
      setCreating(false);
    }
  }, [active?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const create = useMutation({
    mutationFn: () =>
      api.post<Note>("/notes", {
        title: draft.title || "未命名笔记",
        tags: draft.tags || undefined,
        body: draft.body,
        inbox: true,
      }),
    onSuccess: (n) => {
      invalidate();
      setActiveId(n.id);
      setCreating(false);
      void message.success("已存入收件箱");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const save = useMutation({
    mutationFn: () =>
      api.patch(`/notes/${activeId}`, {
        title: draft.title || "未命名笔记",
        tags: draft.tags || null,
        body: draft.body,
      }),
    onSuccess: () => {
      invalidate();
      void message.success("已保存");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const settle = useMutation({
    mutationFn: (id: number) => api.post<{ inbox: boolean }>(`/notes/${id}/settle`),
    onSuccess: (r) => {
      invalidate();
      void message.success(r.inbox ? "已收回件箱" : "已沉淀到归档");
    },
  });
  const pin = useMutation({
    mutationFn: (n: Note) => api.patch(`/notes/${n.id}`, { pinned: !n.pinned }),
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/notes/${id}`),
    onSuccess: () => {
      invalidate();
      setActiveId(null);
      void message.success("已删除");
    },
  });

  const startNew = (title = "") => {
    setActiveId(null);
    setCreating(true);
    setView("inbox");
    setDraft({ title, tags: "", body: "" });
  };

  useEffect(() => {
    const draft = searchParams.get("draft");
    if (!draft) return;
    startNew(draft);
    const next = new URLSearchParams(searchParams);
    next.delete("draft");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const dirty =
    active != null &&
    (draft.title !== active.title || draft.tags !== (active.tags ?? "") || draft.body !== active.body);

  const rows = notes.data ?? [];

  return (
    <div>
      <PageHead
        eyebrow="KNOWLEDGE"
        title="知识库"
        desc="随手记进收件箱，理清了再沉淀归档"
        actions={<Button variant="primary" onClick={() => startNew()}>新建笔记</Button>}
      />

      <div className="filter-bar">
        <div className="seg-ctl">
          <button type="button" className={view === "inbox" ? "on" : undefined} onClick={() => { setView("inbox"); setActiveId(null); }}>
            收件箱
          </button>
          <button type="button" className={view === "archive" ? "on" : undefined} onClick={() => { setView("archive"); setActiveId(null); }}>
            已沉淀
          </button>
          <button type="button" className={view === "all" ? "on" : undefined} onClick={() => { setView("all"); setActiveId(null); }}>
            全部
          </button>
        </div>
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: "var(--text-4)" }} />}
          placeholder="搜标题与正文"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          style={{ width: 220 }}
        />
        {sort.control}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {(tags.data ?? []).slice(0, 8).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTag(tag === t ? undefined : t)}
              className="chip"
              style={{
                cursor: "pointer",
                background: tag === t ? "var(--yellow-bg)" : "transparent",
                borderColor: tag === t ? "var(--yellow-line)" : "var(--line-2)",
                color: tag === t ? "var(--yellow-ink)" : "var(--text-2)",
              }}
            >
              #{t}
            </button>
          ))}
        </div>
        <span className="mono" style={{ marginLeft: "auto", fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
          {rows.length} 篇
        </span>
      </div>

      <div className="cols cols--notes">
        {/* 左：列表 */}
        <Panel no="01" title="笔记" count={`${rows.length} 篇`}>
          {notes.isLoading ? (
            <Loading label="LOADING" />
          ) : rows.length === 0 ? (
            <EmptyState code={view === "inbox" ? "INBOX ZERO" : "EMPTY"}>
              {view === "inbox" ? "收件箱是空的" : "这里还没有笔记"}
            </EmptyState>
          ) : (
            <div ref={list.ref} className={list.className} style={{ maxHeight: "calc(100vh - 260px)", overflowY: "auto" }}>
              {rows.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => setActiveId(n.id)}
                  style={{
                    display: "block",
                    width: "100%",
                    textAlign: "left",
                    padding: "10px 14px",
                    border: 0,
                    borderBottom: "1px solid var(--line)",
                    borderLeft: n.id === activeId ? "var(--strong) solid var(--yellow)" : "var(--strong) solid transparent",
                    background: n.id === activeId ? "var(--yellow-bg)" : "transparent",
                    cursor: "pointer",
                    fontFamily: "inherit",
                    color: "inherit",
                    transition: "background var(--t-fast) var(--ease)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {n.pinned && <PushpinFilled style={{ fontSize: 10, color: "var(--yellow-ink)" }} />}
                    <span className="row-title" style={{ fontWeight: 500 }}>
                      {n.title}
                    </span>
                  </div>
                  <div className="row-sub">{n.body.replace(/[#>*`\-\s]+/g, " ").trim() || "（空白）"}</div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4, fontSize: "var(--fs-micro)", color: "var(--text-4)" }}>
                    <span className="mono">{dayjs(n.updatedAt).format("MM-DD HH:mm")}</span>
                    {n.tags && <span>#{n.tags.split(",").join(" #")}</span>}
                  </div>
                </button>
              ))}
            </div>
          )}
        </Panel>

        {/* 右：编辑器 */}
        <section className="panel" style={{ display: "flex", flexDirection: "column", minHeight: 420 }}>
          <div className="panel-head">
            <span className="panel-no">02</span>
            <h2 className="panel-title">{creating ? "新建笔记" : active ? "编辑" : "编辑器"}</h2>
            {active && <span className="panel-count">{dayjs(active.updatedAt).format("YYYY-MM-DD HH:mm")}</span>}
            {active && (
              <div style={{ display: "flex", gap: 4 }}>
                <Button
                  variant="icon"
                  ariaLabel={active.pinned ? "取消置顶" : "置顶"}
                  onClick={() => pin.mutate(active)}
                  icon={active.pinned ? <PushpinFilled style={{ color: "var(--yellow-ink)" }} /> : <PushpinOutlined />}
                />
                <Button
                  variant="ghost"
                  onClick={() => settle.mutate(active.id)}
                  icon={<ArrowRightOutlined style={{ fontSize: 11 }} />}
                >
                  {active.inbox ? "沉淀归档" : "收回件箱"}
                </Button>
                <Popconfirm
                  title="删除这篇笔记？"
                  okText="删除"
                  cancelText="取消"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => remove.mutate(active.id)}
                >
                  <Button variant="icon" ariaLabel="删除" className="is-danger" icon={<DeleteOutlined />} />
                </Popconfirm>
              </div>
            )}
          </div>

          {!active && !creating ? (
            <EmptyState code="SELECT OR CREATE">从左侧选一篇，或新建一篇</EmptyState>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", flex: 1, padding: "14px 16px" }}>
              <input
                className="input input--borderless"
                placeholder="标题"
                value={draft.title}
                onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
                style={{ fontSize: "var(--fs-xl)", fontWeight: 500 }}
                maxLength={200}
              />
              <input
                className="input input--borderless"
                placeholder="标签，逗号分隔（如：读书,灵感）"
                value={draft.tags}
                onChange={(e) => setDraft((d) => ({ ...d, tags: e.target.value }))}
                style={{ fontSize: "var(--fs-xs)", color: "var(--text-3)", marginTop: 4 }}
                maxLength={200}
              />
              <textarea
                className="textarea input--borderless"
                placeholder="写点什么…支持 Markdown 纯文本"
                value={draft.body}
                onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))}
                style={{ flex: 1, minHeight: 280, marginTop: 10, lineHeight: 1.7 }}
                maxLength={50000}
              />
              {active && <EntityLinks sourceType="note" sourceId={active.id} />}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginTop: 12,
                  paddingTop: 12,
                  borderTop: "1px solid var(--line)",
                }}
              >
                <span className="mono" style={{ fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
                  {draft.body.length} / 50000
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {active && active.inbox && <Chip tone="yellow">收件箱</Chip>}
                  {creating ? (
                    <Button variant="primary" onClick={() => create.mutate()} disabled={create.isPending}>
                      存入收件箱
                    </Button>
                  ) : (
                    <Button variant="primary" onClick={() => save.mutate()} disabled={!dirty || save.isPending}>
                      保存
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

import { TrialReview,VerdictAction } from "../components/planning/TrialReview";
import { LearningSkills } from "../components/project/LearningSkills";
import { LearningActions } from "../components/project/LearningActions";
import { Afterwords } from "../components/planning/Afterwords";
import {exportNote} from "../lib/markdown";
import {Download} from "lucide-react";
import { QueryError } from "../components/ui/query-error";
import { useFeedback, ConfirmAction } from "@/components/ui/overlays";
import { TextInput, Textarea } from "@/components/ui/fields";
import { Combobox } from "@/components/ui/combobox";
import { saveShortcut, useWritingDraft } from "../hooks/useWritingDraft";
import { useRef, useLayoutEffect, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LucideArrowRight, LucideTrash2, LucidePin, LucideSearch } from "lucide-react";
import dayjs from "dayjs";
import { Link, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import type { Note, Project } from "../lib/types";
import { Button, Chip, EmptyState, Loading, Panel } from "../components/ui";
import { useStagger } from "../components/motion/Reveal";
import { useDateSort } from "../components/DateSort";
import { PageHead } from "../components/layout/PageHead";
import { EntityLinks } from "../components/EntityLinks";

type View = "inbox" | "archive" | "all" | "personal" | "project" | "reports";

export function NotesPage() {
  const { message } = useFeedback();
  const sort = useDateSort("Notes");
  const qc = useQueryClient();
  const [view, setView] = useState<View>("all");
  const cache = useWritingDraft<{title:string; tags:string; body:string; projectId?:number; version?:string}>("notes");
  const [projectId, setProjectId] = useState(() => cache.read("new")?.projectId);
  const [version, setVersion] = useState<string>();
  const projects = useQuery({queryKey:["projects"],queryFn:()=>api.get<Project[]>("/projects")});
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [tag, setTag] = useState<string | undefined>();
  const [activeId, setActiveId] = useState<number | null>(null);
  const [draft, setDraft] = useState(() => cache.read("new") ?? { title: "", tags: "", body: "" });
  const [creating, setCreating] = useState(() => !!cache.read("new"));
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedView = searchParams.get("view");
  useEffect(() => {
    if (requestedView === "project") { setView("project"); setTag(undefined); }
    else if (!requestedView) setView(previous => previous === "project" ? "all" : previous);
  }, [requestedView]);
  useEffect(()=>{const filter=searchParams.get("tag");if(!filter)return;setView("all");setTag(filter);const next=new URLSearchParams(searchParams);next.delete("tag");setSearchParams(next,{replace:true})},[searchParams,setSearchParams]);
  const list = useStagger<HTMLDivElement>();
  useEffect(() => {
    if (searchParams.get("view") !== "inbox") return;
    setView("inbox");
    const next = new URLSearchParams(searchParams);
    next.delete("view");
    setSearchParams(next, {replace:true});
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  const [linkedId, setLinkedId] = useState<string | null>(null);
  const include = searchParams.get("note") ?? (String(activeId) === linkedId ? linkedId : null);
  const params = new URLSearchParams();
  if (include) params.set("include", include);
  if (view !== "all" && !searchParams.has("note")) params.set("view", view);
  if (debouncedQ) params.set("q", debouncedQ);
  if (sort.order !== "default") params.set("order", sort.order);
  if (tag) params.set("tag", tag);

  const notes = useQuery({
    queryKey: ["notes", view, debouncedQ, tag, include, sort.order],
    queryFn: () => api.get<Note[]>(`/notes?${params.toString()}`),
  });
  useEffect(() => {
    const requested = searchParams.get("note");
    if (!requested || !notes.isSuccess) return;
    const note = notes.data?.find((item) => item.id === Number(requested));
    if (note) {
      setView("all");
      setLinkedId(requested);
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
    void qc.invalidateQueries({queryKey:["task-learning","skills"]});
    void qc.invalidateQueries({ queryKey: ["notes"] });
    void qc.invalidateQueries({ queryKey: ["note-tags"] });
    void qc.invalidateQueries({ queryKey: ["overview"] });
    void qc.invalidateQueries({ queryKey: ["search"] });
  };

  const active = (notes.data ?? []).find((n) => n.id === activeId) ?? null;

  useLayoutEffect(() => {
    if (active) {
      const stored = cache.read(String(active.id));
      setVersion(stored?.version ?? active.updatedAt);
      setDraft(stored ?? { title: active.title, tags: active.tags ?? "", body: active.body });
      setCreating(false);
    }
  }, [active?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const create = useMutation({
    mutationFn: () =>
      api.post<Note>("/notes", {
        title: draft.title || "未命名笔记",
        tags: draft.tags || undefined,
        body: draft.body,
        projectId, inbox: !projectId,
      }),
    onSuccess: (n) => {
      cache.write("new");
      setTag(undefined);
      setQ("");
      setDebouncedQ("");
      invalidate();
      setActiveId(n.id);
      setCreating(false);
      setView(projectId ? "project" : "inbox");
      void qc.invalidateQueries({queryKey:["entity-links"]});
      void message.success(projectId ? "已沉淀到项目知识" : "已存入收件箱");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const copy = useMutation({
    mutationFn: (id: number) => api.post<Note>("/notes", {
      title: (draft.title || "未命名笔记").slice(0,194) + " · 副本",
      body:draft.body, tags:draft.tags || undefined, inbox:true,
    }).then(note => ({id,note})),
    onSuccess: ({id,note}) => {
      cache.write(String(id));
      invalidate();
      setActiveId(note.id);
      setView("inbox");
      setQ("");
      setDebouncedQ("");
      setTag(undefined);
      void message.success("副本已存入收件箱");
    },
    onError: (error:Error) => void message.error(error.message),
  });
  const save = useMutation({
    mutationFn: () =>
      api.patch<Note>(`/notes/${activeId}`, {
        expectedUpdatedAt: version,
        title: draft.title || "未命名笔记",
        tags: draft.tags || null,
        body: draft.body,
      }),
    onSuccess: (saved) => {
      cache.write(String(saved.id));
      if (saved.id === activeId) setVersion(saved.updatedAt);
      invalidate();
      void message.success("已保存");
    },
    onError: (e: Error) => {
      if (e instanceof ApiError && e.status === 409) {
        void qc.invalidateQueries({queryKey:["notes"]});
      } else void message.error(e.message);
    },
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
    onSuccess: (_,id) => {
      cache.write(String(id));
      invalidate();
      setActiveId(null);
      void message.success("已删除");
    },
  });

  const draftKey = creating ? "new" : String(activeId);
  const writing = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(()=>{
    const node=writing.current
    if(!node||draftKey==="null")return
    const key="lifeos.cursor.notes."+draftKey
    const save=()=>{try{sessionStorage.setItem(key,JSON.stringify([node.selectionStart,node.selectionEnd,node.scrollTop]))}catch{}}
    const frame=requestAnimationFrame(()=>{
      try{
        const position=JSON.parse(sessionStorage.getItem(key)??"null")
        if(position&&document.activeElement!==node){node.setSelectionRange(position[0],position[1]);node.scrollTop=position[2]}
      }catch{}
    })
    node.addEventListener("select",save)
    node.addEventListener("blur",save)
    window.addEventListener("pagehide",save)
    return ()=>{cancelAnimationFrame(frame);node.removeEventListener("select",save);node.removeEventListener("blur",save);window.removeEventListener("pagehide",save)}
  },[draftKey]);
  const changeDraft = (patch: Partial<typeof draft> & {projectId?:number}) => {
    const nextVersion = active && !cache.read(draftKey) &&
      active.title === draft.title && active.body === draft.body && (active.tags ?? "") === draft.tags
      ? active.updatedAt : version;
    setVersion(nextVersion);
    const next = {...draft, projectId, version:nextVersion, ...patch};
    setDraft(next);
    cache.write(draftKey, next);
  };
  const startNew = (title = "", project?:number, initialTags="") => {
    const stored = cache.read("new");
    setActiveId(null);
    setCreating(true);
    setProjectId(stored ? stored.projectId : project);
    setVersion(undefined);
    setView("inbox");
    setDraft(stored ?? { title, tags: initialTags, body: "" });
    if (stored && title) void message.info("已恢复未保存笔记，请先保存或丢弃");
    requestAnimationFrame(() => document.getElementById("note-title")?.focus());
  };

  useEffect(() => {
    const draft = searchParams.get("draft");
    if (!draft) return;
    startNew(draft, Number(searchParams.get("projectId")) || undefined);
    const next = new URLSearchParams(searchParams);
    next.delete("draft");
    next.delete("projectId");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const dirty =
    active != null &&
    (draft.title !== active.title || draft.tags !== (active.tags ?? "") || draft.body !== active.body);

  const rows = notes.data ?? [];

  return (
    <div>
      <PageHead
        title="笔记"
        actions={<Button variant="primary" onClick={() => startNew()}>{cache.read("new") ? "继续草稿" : "新建笔记"}</Button>}
      />

      <LearningSkills onNew={()=>{
        if(cache.read("new")||creating){void message.info("请先保存当前新建笔记，或为它添加「能力方向」标签");return;}
        startNew("",undefined,"能力方向");
      }}/>
      <div className="filter-bar">
        <div className="seg-ctl" style={{flexWrap:"wrap"}}>
          {(["project","personal","reports"] as const).map((v,i)=><button key={v} type="button"
            className={view===v ? "on" : undefined} onClick={()=>{setView(v);setActiveId(null);setTag(undefined);}}>
            {["项目资料","个人笔记","成长复盘"][i]}</button>)}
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
        <TextInput
          allowClear
          prefix={<LucideSearch style={{ color: "var(--text-4)" }} />}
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
          {notes.isError && !notes.data ? <QueryError retry={() => notes.refetch()} /> : notes.isLoading ? (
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
                    {n.pinned && <LucidePin fill="currentColor" style={{ fontSize: 10, color: "var(--yellow-ink)" }} />}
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
        <section className="panel" style={{ display: "flex", flexDirection: "column", minHeight: 420 }}
          onKeyDown={e => saveShortcut(e, () => {
            if (creating && !create.isPending) create.mutate();
            else if (active && dirty && !save.isPending) save.mutate();
          })}>
          <div className="panel-head">
            <span className="panel-no">02</span>
            <h2 className="panel-title">{creating ? "新建笔记" : active ? "编辑" : "编辑器"}</h2>
            {(creating || active) && cache.status(draftKey, () => {
              if (active) {
                setVersion(active.updatedAt);
                setDraft({title:active.title, tags:active.tags ?? "", body:active.body});
              } else { setCreating(false); setProjectId(undefined); }
            })}
            {active && <span className="panel-count">{dayjs(active.updatedAt).format("YYYY-MM-DD HH:mm")}</span>}
            {active && (
              <div style={{ display: "flex", gap: 4 }}>
                <Button
                  variant="icon"
                  ariaLabel="导出 Markdown" title={dirty?"请先保存修改":"导出 Markdown"} disabled={dirty} icon={<Download/>} onClick={()=>exportNote(active)}/>
                <Button variant="icon"
                  ariaLabel={active.pinned ? "取消置顶" : "置顶"}
                  disabled={dirty}
                  onClick={() => pin.mutate(active)}
                  icon={active.pinned ? <LucidePin fill="currentColor" style={{ color: "var(--yellow-ink)" }} /> : <LucidePin />}
                />
                <Button
                  variant="ghost"
                  disabled={dirty}
                  onClick={() => settle.mutate(active.id)}
                  icon={<LucideArrowRight style={{ fontSize: 11 }} />}
                >
                  {active.inbox ? "沉淀归档" : "收回件箱"}
                </Button>
                <ConfirmAction
                  title="删除这篇笔记？"
                  okText="删除"
                  cancelText="取消"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => remove.mutate(active.id)}
                >
                  <Button disabled={!!active.outcomeRecord} variant="icon" ariaLabel="删除" className="is-danger" icon={<LucideTrash2 />} />
                </ConfirmAction>
              </div>
            )}
          </div>

          {!active && !creating ? (
            <EmptyState code="SELECT OR CREATE">从左侧选一篇，或新建一篇</EmptyState>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", flex: 1, padding: "14px 16px" }}>
              <TextInput
                className="input input--borderless"
                id="note-title" placeholder="标题"
                readOnly={!!active?.outcomeRecord || create.isPending || save.isPending || copy.isPending} value={draft.title}
                onChange={(e) => changeDraft({ title: e.target.value })}
                style={{ fontSize: "var(--fs-xl)", fontWeight: 500 }}
                maxLength={200}
              />
              <TextInput
                className="input input--borderless"
                placeholder="标签，逗号分隔（如：读书,灵感）"
                readOnly={!!active?.outcomeRecord || create.isPending || save.isPending || copy.isPending} value={draft.tags}
                onChange={(e) => changeDraft({ tags: e.target.value })}
                style={{ fontSize: "var(--fs-xs)", color: "var(--text-3)", marginTop: 4 }}
                maxLength={200}
              />
              {creating && <Combobox allowClear showSearch placeholder="个人知识 · 可选关联项目"
                disabled={create.isPending} value={projectId} onChange={id => { setProjectId(id); changeDraft({projectId:id}); }} options={projects.data?.map(p=>({value:p.id,label:p.name}))} />}
              {active && dirty && version && version !== active.updatedAt && (
                <div role="alert">原文已更新
                  <Button size="sm" disabled={copy.isPending} onClick={() => copy.mutate(active.id)}>另存为副本</Button>
                </div>
              )}
              {active?.outcomeRecord && <small>成果标准和确认记录只读，可在 OKR 中查看。</small>}
              {active?.reportKey && (active.reportKey.startsWith("quarter-review/")
                ? <Link to={"/goals?focus="+Number(active.reportKey.split("/")[2])}>查看当前关键结果 →</Link>
                : active.reportKey.startsWith("trial-result/")
                ? <Link to={"/notes?note="+Number(active.reportKey.split("/")[1])}>查看原判断与历次验证 →</Link>
                : active.reportKey.startsWith("trial/") || active.reportKey.startsWith("learning-ref/") || active.reportKey.startsWith("learning-step/")
                ? <Link to={"/notes?note="+Number(active.reportKey.split("/")[1])}>回到学习问题 →</Link>
                : active.reportKey.startsWith("learning/")
                ? <Link to={"/tasks?focusTask="+Number(active.reportKey.split("/")[1])}>回到原任务继续尝试 →</Link>
                : active.reportKey.startsWith("commitment/")
                ? <small>季度承诺原文只读，可在 OKR 的季度项目中追加调整。</small>
                : active.reportKey.startsWith("week-decision/")
                ? <small>项目取舍原文只读。可在领域的本周时间中追加新决定。</small>
                : active.reportKey.startsWith("afterword/")
                ? <small>后记与批注时的原文只读，不随复盘更新。</small>
                : <Afterwords key={active.id} note={active} />)}
              <Textarea ref={writing} data-work-note={active?.id} readOnly={!!active?.outcomeRecord || !!active?.reportKey || create.isPending || save.isPending || copy.isPending}
                className="textarea input--borderless"
                placeholder="写点什么…支持 Markdown 纯文本"
                value={active?.reportKey ? active.body : draft.body}
                onChange={(e) => changeDraft({ body: e.target.value })}
                style={{ flex: 1, minHeight: 280, marginTop: 10, lineHeight: 1.7 }}
                maxLength={50000}
              />
              {active?.reportKey?.startsWith("trial-result/") && <VerdictAction key={active.id} trial={Number(active.reportKey.split("/")[1])} id={active.id}/>}
              {active?.reportKey?.startsWith("trial/") && <TrialReview key={active.id} id={active.id}/>}
              {active?.reportKey?.startsWith("learning/") && <div key={active.id}>
                <LearningActions question={active.id} />
              </div>}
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
                  {(active?.reportKey ? active.body : draft.body).length} / 50000
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {active && active.inbox && <Chip tone="yellow">收件箱</Chip>}
                  {creating ? (
                    <Button variant="primary" onClick={() => create.mutate()} disabled={create.isPending}>
                      {projectId ? "沉淀项目经验" : "存入收件箱"}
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

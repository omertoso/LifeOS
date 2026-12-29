import { exportNote, exportProject } from "../lib/markdown";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, Link2, Pin, Unlink } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "../lib/api";
import type { Note } from "../lib/types";
import { PageHead } from "../components/layout/PageHead";
import { Button, Loading, Segmented } from "../components/ui";
import { ConfirmAction, WorkspaceDialog } from "../components/ui/overlays";
import { TextInput, Textarea } from "../components/ui/fields";
import { QueryError } from "../components/ui/query-error";
import { saveShortcut, useWritingDraft } from "../hooks/useWritingDraft";
import "../styles/wiki.css";

type Entry = Pick<Note, "id" | "title" | "tags" | "updatedAt" | "pinned" | "reportKey"> & { linkId?: number };
type Index = { project: { name: string }; docs: Entry[] };
type Draft = { title: string; body: string; tags: string; expectedUpdatedAt?: string };
const templates = [
  { label: "空白", value: "项目资料", body: "" },
  { label: "决策", value: "决策", body: "背景\n\n备选方案\n\n决定与理由\n\n复查条件\n" },
  { label: "复盘", value: "项目复盘", body: "目标与结果\n\n有效做法\n\n偏差与原因\n\n下一步\n" },
];
function useIndex(project: number, available = false) {
  const [text, set] = useState(""),
    [q, search] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => search(text.trim()), 180);
    return () => clearTimeout(timer);
  }, [text]);
  const result = useQuery({
    queryKey: ["notes", "wiki", project, available, q],
    staleTime: 0,
    queryFn: () =>
      api.get<Index>(
        "/workbench/wiki/" + project + "?" + new URLSearchParams({ q, available: available ? "1" : "0" }),
      ),
  });
  return {
    text,
    set,
    reset: () => {
      set("");
      search("");
    },
    ...result,
  };
}
function useRefresh() {
  const qc = useQueryClient();
  return (skipDoc?: number) =>
    Promise.all(
      ["notes", "entity-links", "note-tags", "search", "entity-link-options"].map((key) =>
        qc.invalidateQueries({
          queryKey: [key],
          predicate: (query) => !skipDoc || query.queryKey[1] !== "wiki-doc" || query.queryKey[3] !== skipDoc,
        }),
      ),
    );
}
const failed = (e: Error) => {
  toast.error(e.message);
};
function Writer({
  project,
  note,
  close,
  done,
}: {
  project: number;
  note?: Note;
  close: () => void;
  done: (id: number) => void;
}) {
  const cache = useWritingDraft<Draft>("wiki." + project);
  const key = String(note?.id ?? "new");
  const initial: Draft = {
    title: note?.title ?? "",
    body: note?.body ?? "",
    tags: note?.tags ?? "项目资料",
    expectedUpdatedAt: note?.updatedAt,
  };
  const [draft, set] = useState(() => cache.read(key) ?? initial);
  const refresh = useRefresh();
  const update = (patch: Partial<Draft>) => {
    const next = { ...draft, ...patch };
    set(next);
    cache.write(key, next);
  };
  const save = useMutation({
    mutationFn: (copy: boolean) =>
      note && !copy
        ? api.patch<Note>("/notes/" + note.id, {
            title: draft.title,
            body: draft.body,
            expectedUpdatedAt: draft.expectedUpdatedAt,
          })
        : api.post<Note>("/notes", {
            title: copy ? draft.title.trim().slice(0, 195) + " · 副本" : draft.title,
            body: draft.body,
            tags: draft.tags,
            projectId: project,
            inbox: false,
          }),
    onSuccess: async (n) => {
      cache.write(key);
      await refresh();
      done(n.id);
      toast.success("已保存到笔记");
    },
    onError: failed,
  });
  const submit = () => {
    if (!save.isPending && draft.title.trim()) save.mutate(false);
  };
  return (
    <WorkspaceDialog
      open
      title={note ? "编辑文档" : "新建文档"}
      width={760}
      onCancel={() => {
        if (!save.isPending) close();
      }}
      confirmLoading={save.isPending}
      onOk={submit}
      okText="保存"
      okButtonProps={{ disabled: !draft.title.trim() }}
    >
      <div className="desk-stack" onKeyDown={(e) => saveShortcut(e, submit)}>
        {!note && (
          <Segmented
            value={draft.tags}
            options={templates}
            onChange={(tags) => {
              const previous = templates.find((t) => t.value === draft.tags);
              const next = templates.find((t) => t.value === tags);
              update({ tags, body: draft.body === previous?.body ? (next?.body ?? "") : draft.body });
            }}
          />
        )}
        <TextInput
          autoFocus
          aria-label="文档标题"
          placeholder="文档标题"
          value={draft.title}
          maxLength={200}
          disabled={save.isPending}
          onChange={(e) => update({ title: e.target.value })}
        />
        <Textarea
          aria-label="文档正文"
          placeholder="记录项目背景、做法与结论"
          value={draft.body}
          rows={13}
          maxLength={50000}
          disabled={save.isPending}
          onChange={(e) => update({ body: e.target.value })}
        />
        <div className="desk-tools">
          <span className="card-meta">⌘ / Ctrl S 保存 · 与笔记库共用原文</span>
          {cache.status(key, () => set(initial))}
          {save.error instanceof ApiError && save.error.status === 409 && (
            <Button size="sm" disabled={!draft.title.trim()} onClick={() => save.mutate(true)}>
              另存为副本
            </Button>
          )}
        </div>
      </div>
    </WorkspaceDialog>
  );
}
function Attach({ project, close, done }: { project: number; close: () => void; done: (id: number) => void }) {
  const list = useIndex(project, true);
  const refresh = useRefresh();
  const add = useMutation({
    mutationFn: (id: number) =>
      api.post("/links", { sourceType: "project", sourceId: project, targetType: "note", targetId: id }),
    onSuccess: async (_, id) => {
      await refresh();
      done(id);
    },
    onError: failed,
  });
  return (
    <WorkspaceDialog
      open
      title="关联已有笔记"
      onCancel={() => {
        if (!add.isPending) close();
      }}
      footer={null}
    >
      <TextInput
        autoFocus
        aria-label="搜索笔记库"
        placeholder="搜索标题、标签或正文"
        value={list.text}
        onChange={(e) => list.set(e.target.value)}
      />
      <div className="wiki-options">
        {list.isError ? (
          <QueryError retry={list.refetch} />
        ) : !list.data ? (
          <Loading />
        ) : list.data.docs.length ? (
          list.data.docs.map((n) => (
            <button key={n.id} disabled={add.isPending} onClick={() => add.mutate(n.id)}>
              {n.title}
              <small>
                {n.tags} · {n.updatedAt.slice(0, 10)}
              </small>
            </button>
          ))
        ) : (
          <p>没有可关联的笔记</p>
        )}
      </div>
    </WorkspaceDialog>
  );
}
function Reader({
  project,
  entry,
  clear,
  done,
}: {
  done: (id: number) => void;
  project: number;
  entry: Entry;
  clear: () => void;
}) {
  const refresh = useRefresh();
  const [editing, edit] = useState(false);
  const doc = useQuery({
    queryKey: ["notes", "wiki-doc", project, entry.id],
    staleTime: 0,
    queryFn: () => api.get<Note>("/workbench/wiki/" + project + "?note=" + entry.id),
  });
  const unlink = useMutation({
    mutationFn: (id: number) => api.del("/links/" + id),
    onSuccess: async () => {
      clear();
      await refresh(entry.id);
      toast.success("已解除关联，原文保留在笔记库");
    },
    onError: failed,
  });
  if (doc.isError) return <QueryError retry={doc.refetch} />;
  if (!doc.data) return <Loading />;
  const n = doc.data;
  return (
    <article className="wiki-reader">
      <div className="desk-tools">
        <Link to={"/notes?note=" + n.id}>笔记原文 ↗</Link>
        <Button size="sm" onClick={() => exportNote(n)}>
          导出 Markdown
        </Button>
        {!n.reportKey && !n.outcomeRecord && (
          <Button size="sm" onClick={() => edit(true)}>
            编辑文档
          </Button>
        )}
        {entry.linkId && (
          <ConfirmAction
            title="从项目移除这篇文档？"
            description="仅解除项目关联，笔记库原文和其他项目不受影响。"
            okText="解除关联"
            onConfirm={() => unlink.mutate(entry.linkId!)}
          >
            <Button size="sm" icon={<Unlink />} disabled={unlink.isPending}>
              移出项目
            </Button>
          </ConfirmAction>
        )}
      </div>
      <h2>{n.title}</h2>
      <span className="card-meta">
        {n.tags || "笔记"} · {new Date(n.updatedAt).toLocaleDateString("zh-CN")}
      </span>
      <div className="wiki-body">{n.body || "暂无正文"}</div>
      {editing && (
        <Writer
          project={project}
          note={n}
          close={() => edit(false)}
          done={(id) => {
            edit(false);
            if (id !== n.id) done(id);
          }}
        />
      )}
    </article>
  );
}
export function ProjectWikiPage() {
  const project = Number(useParams().id);
  return <Wiki key={project} project={project} />;
}
function Wiki({ project }: { project: number }) {
  const navigate = useNavigate();
  const bundle = useMutation({ mutationFn: () => exportProject(project), onError: failed });
  const list = useIndex(project);
  const [params, change] = useSearchParams();
  const [modal, open] = useState<"new" | "attach">();
  const [filter, select] = useState("全部");
  const docs = (list.data?.docs ?? []).filter(
    (n) => filter === "全部" || n.tags?.split(/[,，]/).some((t) => t.trim() === filter),
  );
  const requested = Number(params.get("note"));
  const active = docs.find((n) => n.id === requested) ?? docs[0];
  const done = (id: number) => {
    open(undefined);
    select("全部");
    list.reset();
    change({ note: String(id) }, { replace: true });
  };
  return (
    <div className="wiki">
      <Link className="desk-tools" to={"/projects/" + project}>
        <ChevronLeft size={15} />
        {list.data?.project.name ?? "返回项目"}
      </Link>
      <PageHead
        title="项目资料"
        actions={
          <>
            <Button
              disabled={!list.data}
              onClick={() =>
                navigate(
                  "/notes?" +
                    new URLSearchParams({
                      draft: list.data!.project.name + " · 项目经验",
                      projectId: String(project),
                    }),
                )
              }
            >
              沉淀经验
            </Button>
            <Button
              disabled={bundle.isPending || !list.data}
              title="导出项目概览、任务、里程碑与全部已保存资料"
              onClick={() => bundle.mutate()}
            >
              {bundle.isPending ? "打包中…" : "导出项目 ZIP"}
            </Button>
            <Button icon={<Link2 />} onClick={() => open("attach")}>
              关联笔记
            </Button>
            <Button variant="primary" ariaLabel="新建文档" onClick={() => open("new")}>
              新建文档
            </Button>
          </>
        }
      />
      <div className="wiki-layout">
        <aside className="desk-stack">
          <TextInput
            aria-label="搜索项目文档"
            placeholder="搜索标题、标签或正文"
            allowClear
            value={list.text}
            onChange={(e) => list.set(e.target.value)}
          />
          <Segmented
            value={filter}
            onChange={select}
            options={["全部", "决策", "专注记录", "项目复盘"].map((value) => ({
              value,
              label: value === "专注记录" ? "专注" : value === "项目复盘" ? "复盘" : value,
            }))}
          />
          <nav className="wiki-options" aria-label="文档目录">
            {docs.map((n) => (
              <button
                key={n.id}
                aria-current={n.id === active?.id ? "page" : undefined}
                onClick={() => change({ note: String(n.id) }, { replace: true })}
              >
                {n.pinned && <Pin size={13} />}
                {n.title}
                <small>
                  {n.updatedAt.slice(0, 10)} · {n.tags || "笔记"}
                </small>
              </button>
            ))}
          </nav>
        </aside>
        {list.isError ? (
          <QueryError retry={list.refetch} />
        ) : !list.data ? (
          <Loading />
        ) : active ? (
          <Reader
            done={done}
            key={active.id}
            entry={active}
            project={project}
            clear={() => change({}, { replace: true })}
          />
        ) : (
          <p className="wiki-empty">
            {filter === "全部" && !list.text ? "新建文档，或从笔记库关联已有笔记。" : "没有匹配的项目文档"}
          </p>
        )}
      </div>
      {modal === "new" && <Writer project={project} close={() => open(undefined)} done={done} />}
      {modal === "attach" && <Attach project={project} close={() => open(undefined)} done={done} />}
    </div>
  );
}

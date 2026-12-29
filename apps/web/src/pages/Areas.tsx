import { goalFraction } from "@lifeos/shared";
import { DecisionArchive } from "../components/planning/DecisionArchive";
import { WeekCapacity, type CapacityArea } from "../components/planning/WeekCapacity";
import { AreaWeek, type AreaWeekRecord } from "../components/planning/AreaWeek";
import { duration } from "../lib/duration";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, BookOpen, FolderKanban, Target, Unlink, Plus } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "../lib/api";
import type { Note, Goal, Project } from "../lib/types";
import { PageHead } from "../components/layout/PageHead";
import { Bar, Button, EmptyState, Loading, Panel, Segmented } from "../components/ui";
import { TextInput, Textarea } from "../components/ui/fields";
import { ConfirmAction, WorkspaceDialog } from "../components/ui/overlays";
import { Combobox } from "../components/ui/combobox";
import { QueryError } from "../components/ui/query-error";
import "../styles/areas.css";

type Area = Note & CapacityArea;
const priorities = ["重点投入", "保持现状", "暂缓"];
const priorityTag = (value: string) => "领域投入/" + value;
const priorityTags = new Set(priorities.map(priorityTag));
function areaPriority(tags?: string | null) {
  const values = tags?.split(/[,，]/).map(t => t.trim());
  return priorities.find(value => values?.includes(priorityTag(value))) ?? "";
}
type Origin = { linkId: number | null; via: number[] };
type Detail = {
  weeks?: AreaWeekRecord[];
  sessions: { id: number; title: string; seconds: number; started: string; via: number[] }[];
  projects: (Pick<Project, "id" | "name" | "nextAction" | "status"> & { open: number; linkId: number })[];
  goals: (Pick<Goal, "id" | "title" | "progressValue" | "targetValue" | "baseline" | "unit" | "stage"> & Origin)[];
  notes: (Pick<Note, "id" | "title" | "updatedAt"> & Origin)[];
};
const tabs = { project: "项目", goal: "OKR", note: "知识" };
type Kind = keyof typeof tabs;
const error = (e: Error) => {
  toast.error(e.message);
};
function useRefresh() {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      ["notes", "note-tags", "search", "entity-links", "entity-link-options", "tasks"].map((key) =>
        qc.invalidateQueries({ queryKey: [key] }),
      ),
    );
}
function Editor({ note, close, saved }: { note?: Area; close: () => void; saved: (n: Note) => void }) {
  const [title, name] = useState(note?.title ?? ""),
    [body, write] = useState(note?.body ?? "");
  const original = areaPriority(note?.tags);
  const [priority, setPriority] = useState(original);
  const tags = (note?.tags ?? "生活领域").split(/[,，]/).filter(t => !priorityTags.has(t.trim()));
  if (priority) tags.push(priorityTag(priority));
  const updatedTags = tags.join(",");
  const tooLong = priority !== original && updatedTags.length > 200;
  const save = useMutation({
    mutationFn: () =>
      note
        ? api.patch<Note>("/notes/" + note.id, {
            title, body, expectedUpdatedAt: note.updatedAt,
            ...(priority !== original ? { tags: updatedTags } : {}),
          })
        : api.post<Note>("/notes", { title, body, inbox: false, tags: updatedTags }),
    onSuccess: saved,
    onError: error,
  });
  function submit() {
    if (title.trim() && !tooLong && !save.isPending) save.mutate();
  }
  return (
    <WorkspaceDialog
      open
      title={note ? "编辑领域" : "新建领域"}
      onCancel={close}
      onOk={submit}
      okText="保存"
      confirmLoading={save.isPending}
      okButtonProps={{ disabled: !title.trim() || tooLong }}
    >
      <div
        className="desk-stack"
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            e.stopPropagation();
            submit();
          }
        }}
      >
        <TextInput
          autoFocus
          aria-label="领域名称"
          placeholder="领域名称，如学习与研究"
          maxLength={200}
          value={title}
          onChange={(e) => name(e.target.value)}
        />
        <label className="desk-tools plan-form">
          当前投入
          <select value={priority} onChange={e => setPriority(e.target.value)} disabled={save.isPending}>
            <option value="">未设定</option>
            {priorities.map(value => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        {tooLong && <small role="alert">标签长度超过 200 字，请先精简原笔记的标签。</small>}
        {priority === "暂缓" && <small>暂缓仅标记投入意向，仍保留项目、任务和提醒。</small>}
        <Textarea
          aria-label="长期方向"
          placeholder="希望长期维持的状态或方向"
          rows={5}
          maxLength={50000}
          value={body}
          onChange={(e) => write(e.target.value)}
        />
        <span className="card-meta">同步保存为「生活领域」笔记</span>
      </div>
    </WorkspaceDialog>
  );
}
function Attach({
  area,
  kind,
  exclude,
  close,
}: {
  area: number;
  kind: Kind;
  exclude: number[];
  close: () => void;
}) {
  const [targetId, choose] = useState<number>();
  const refresh = useRefresh();
  const opts = useQuery({
    queryKey: ["entity-link-options", kind],
    queryFn: () => api.get<{ id: number; title: string; subtitle: string | null }[]>("/links/options/" + kind),
  });
  const save = useMutation({
    mutationFn: () =>
      api.post("/links", { sourceType: "note", sourceId: area, targetType: kind, targetId, relation: "related" }),
    onSuccess: async () => {
      await refresh();
      close();
    },
    onError: error,
  });
  return (
    <WorkspaceDialog
      open
      title={"关联" + tabs[kind]}
      onCancel={close}
      confirmLoading={save.isPending}
      onOk={() => {
        if (targetId && !save.isPending) save.mutate();
      }}
      okText="建立关联"
      okButtonProps={{ disabled: !targetId }}
    >
      {opts.isError ? (
        <QueryError retry={opts.refetch} />
      ) : (
        <Combobox
          showSearch
          placeholder="搜索名称"
          aria-label="关联对象"
          loading={opts.isLoading}
          value={targetId}
          onChange={choose}
          options={(opts.data ?? [])
            .filter(
              (o) =>
                !exclude.includes(o.id) &&
                (kind !== "note" ||
                  (o.id !== area &&
                    !o.subtitle?.split(/[,，]/).some((t) => ["生活领域", "归档领域"].includes(t.trim())))),
            )
            .map((o) => ({ value: o.id, label: o.title }))}
        />
      )}
    </WorkspaceDialog>
  );
}
function FocusSummary({ data }: { data: Detail }) {
  const [period, set] = useState("7");
  if (!data.sessions?.length) return null;
  const now = new Date(),
    start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - Number(period) + 1);
  const buckets = new Map<number, { seconds: number; items: Detail["sessions"] }>();
  let total = 0,
    count = 0;
  for (const session of data.sessions) {
    const date = new Date(session.started);
    if (date < start || date > now) continue;
    const key = session.via.length === 1 ? session.via[0]! : session.via.length ? -1 : 0;
    const bucket = buckets.get(key) ?? { seconds: 0, items: [] as Detail["sessions"] };
    bucket.items.push(session);
    bucket.seconds += session.seconds;
    buckets.set(key, bucket);
    total += session.seconds;
    count++;
  }
  return (
    <Panel
      title="专注分配"
      extra={
        <Segmented
          value={period}
          onChange={set}
          options={[
            { label: "近 7 天", value: "7" },
            { label: "近 30 天", value: "30" },
          ]}
        />
      }
    >
      <div className="area-empty" aria-live="polite">
        {duration(total)} · {count} 次 · 按开始日统计
      </div>
      {[...buckets]
        .sort((a, b) => b[1].seconds - a[1].seconds)
        .map(([key, b]) => (
          <details className="area-focus" key={key}>
            <summary>
              {key === -1 ? "多项目共享" : key === 0 ? "直接关联" : data.projects.find((p) => p.id === key)?.name}{" "}
              · {duration(b.seconds)}
              <Bar value={total ? b.seconds / total : 0} />
            </summary>
            {b.items.map((s) => (
              <Link key={s.id} to={"/notes?note=" + s.id}>
                {new Date(s.started).toLocaleDateString("zh-CN")} · {s.title} · {duration(s.seconds)}
              </Link>
            ))}
          </details>
        ))}
    </Panel>
  );
}
function Overview({ area }: { area: Area }) {
  const [kind, set] = useState<Kind>();
  const refresh = useRefresh();
  const remove = useMutation({
    mutationFn: (id: number) => api.del("/links/" + id),
    onSuccess: refresh,
    onError: error,
  });
  const { data, isError, refetch } = useQuery({
    queryKey: ["entity-links", "area", area.id],
    queryFn: () => api.get<Detail>("/workbench/areas/" + area.id),
  });
  if (isError) return <QueryError retry={refetch} />;
  if (!data) return <Loading />;
  const names = new Map(data.projects.map((p) => [p.id, p.name]));
  const via = (r: Origin) => r.via.map((id) => names.get(id)).join(" · ");
  const groups = {
    project: data.projects.map((p) => ({
      ...p,
      title: p.name,
      to: "/projects/" + p.id,
      meta: [
        { idea: "构想", active: "进行中", paused: "暂停", done: "完成", archived: "归档" }[p.status],
        p.open + " 项待办",
        p.nextAction,
      ]
        .filter(Boolean)
        .join(" · "),
      ratio: null,
    })),
    goal: data.goals.map((g) => ({
      ...g,
      to: "/goals?focus=" + g.id,
      meta: [
        g.progressValue + " / " + g.targetValue + (g.unit ?? ""),
        g.stage === "done" ? "已完成" : g.stage === "archived" ? "已归档" : "",
        via(g),
      ]
        .filter(Boolean)
        .join(" · "),
      ratio: goalFraction(g.progressValue, g.targetValue, g.baseline),
    })),
    note: data.notes.map((n) => ({
      ...n,
      to: "/notes?note=" + n.id,
      meta: [n.updatedAt.slice(0, 10), via(n)].filter(Boolean).join(" · "),
      ratio: null,
    })),
  };
  return (
    <>
      <AreaWeek area={area} weeks={data.weeks ?? []} sessions={data.sessions ?? []} />
      <FocusSummary data={data} />
      {(Object.keys(tabs) as Kind[]).map((k) => (
        <Panel
          key={k}
          title={tabs[k]}
          icon={{ project: <FolderKanban />, goal: <Target />, note: <BookOpen /> }[k]}
          count={groups[k].length}
          extra={
            !area.archived && (
              <Button size="sm" variant="ghost" icon={<Plus />} onClick={() => set(k)}>
                关联{tabs[k]}
              </Button>
            )
          }
        >
          {groups[k].length === 0 && (
            <p className="area-empty">
              {k === "project" ? "关联项目，汇总其中的 OKR 和笔记" : "暂无关联" + tabs[k]}
            </p>
          )}
          {groups[k].map((r) => (
            <div className="area-row" key={r.id}>
              <Link to={r.to}>
                <strong>{r.title}</strong>
                <span className="card-meta">{r.meta}</span>
                {r.ratio !== null && <Bar value={r.ratio} />}
              </Link>
              {r.linkId && !area.archived && (
                <ConfirmAction
                  title={"解除与「" + r.title + "」的关联？"}
                  description={
                    k === "project"
                      ? "项目下的内容将不再自动汇入，原始记录不变。"
                      : "保留原始记录及通过项目汇入的内容。"
                  }
                  okText="解除"
                  onConfirm={() => remove.mutate(r.linkId!)}
                >
                  <Button variant="ghost" size="sm" ariaLabel={"解除关联 " + r.title} icon={<Unlink />} />
                </ConfirmAction>
              )}
            </div>
          ))}
        </Panel>
      ))}
      {kind && (
        <Attach
          area={area.id}
          kind={kind}
          exclude={groups[kind].filter((r) => r.linkId).map((r) => r.id)}
          close={() => set(undefined)}
        />
      )}
    </>
  );
}
export function AreasPage() {
  const [params, change] = useSearchParams();
  const [editor, edit] = useState<Area | "new">();
  const refresh = useRefresh();
  const { data, isError, error: loadError, refetch } = useQuery({
    queryKey: ["notes", "areas"],
    queryFn: () => api.get<Area[]>("/workbench/areas"),
  });
  const selected = data?.find((n) => n.id === Number(params.get("area")));
  const archived = selected?.archived ?? params.get("view") === "archive";
  const list = data?.filter((a) => a.archived === archived) ?? [];
  const area = selected ?? list[0];
  const toggle = useMutation({
    mutationFn: (a: Area) => {
      const tags = (a.tags ?? "")
        .split(/[,，]/)
        .map((t) => t.trim())
        .filter((t) => t && !["生活领域", "归档领域"].includes(t));
      tags.push(a.archived ? "生活领域" : "归档领域");
      return api.patch("/notes/" + a.id, { tags: tags.join(","), expectedUpdatedAt: a.updatedAt });
    },
    onSuccess: async (_, a) => {
      await refresh();
      change(a.archived ? { area: String(a.id) } : {}, { replace: true });
      toast.success(a.archived ? "已恢复领域" : "已移至归档");
    },
    onError: error,
  });
  return (
    <div>
      <PageHead
        title="领域"
        actions={
          <Button variant="primary" onClick={() => edit("new")}>
            新建领域
          </Button>
        }
      />
      <DecisionArchive />
      {isError ? (
        <QueryError
          retry={refetch}
          message={
            loadError instanceof ApiError && loadError.status === 404
              ? "领域接口不可用，请检查后端版本并重启服务"
              : undefined
          }
        />
      ) : !data ? (
        <Loading />
      ) : (
        <>
        {!archived && area?.week && <WeekCapacity key={area.week} monday={area.week} areas={list} />}
        <div className="areas">
          <nav aria-label="领域列表">
            <Segmented
              value={archived ? "archive" : "active"}
              options={[
                { value: "active", label: "持续关注" },
                { value: "archive", label: "已归档" },
              ]}
              onChange={(view) => change({ view })}
            />
            <div className="area-list">
              {list.map((n) => (
                <Link key={n.id} to={"?area=" + n.id} aria-current={n.id === area?.id ? "page" : undefined}>
                  <span>{n.title}</span>
                  {areaPriority(n.tags) && <small>{areaPriority(n.tags)}</small>}
                </Link>
              ))}
            </div>
          </nav>
          {area ? (
            <div className="desk-stack">
              <div className="desk-tools">
                <h2 className="area-name">{area.title}</h2>
                {areaPriority(area.tags) && <span className="card-meta">{areaPriority(area.tags)}</span>}
                <Link className="card-meta" to={"/notes?note=" + area.id}>
                  查看原文
                </Link>
                {!archived && (
                  <Button size="sm" onClick={() => edit(area)}>
                    编辑
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={toggle.isPending}
                  icon={archived ? <ArchiveRestore /> : <Archive />}
                  onClick={() => toggle.mutate(area)}
                >
                  {archived ? "恢复" : "归档"}
                </Button>
              </div>
              {area.body && <p className="area-intro">{area.body}</p>}
              <Overview key={area.id} area={area} />
            </div>
          ) : (
            <EmptyState>
              {archived ? "还没有归档领域" : "新建一个长期关注的领域，串联项目、OKR 和知识。"}
            </EmptyState>
          )}
        </div>
        </>
      )}
      {editor && (
        <Editor
          note={editor === "new" ? undefined : editor}
          close={() => edit(undefined)}
          saved={async (n) => {
            await refresh();
            edit(undefined);
            change({ area: String(n.id) });
          }}
        />
      )}
    </div>
  );
}

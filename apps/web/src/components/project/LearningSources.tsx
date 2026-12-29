import { readLocal } from "../../lib/local";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { saveShortcut, useWritingDraft } from "../../hooks/useWritingDraft";
import { Button } from "../ui";
import { Textarea, TextInput } from "../ui/fields";
import { QueryError } from "../ui/query-error";

type Local = { kind: "note" | "rss"; id: number; title: string; version: string };
type Source = Local | { kind: "obsidian"; vault: string; file: string };
type Draft = { source?: Source; context: string };
type Saved = { id: number; title: string; body: string; kind: string; target: number | null };
const label = (item: Local) => (item.kind === "rss" ? "RSS" : "项目资料") + " #" + item.id + " · " + item.title;
const keyOf = (item: Local) => item.kind + "-" + item.id;
function Original({ row }: { row: Saved }) {
  if (row.kind === "obsidian") {
    const uri = row.body.split("\n")[0] ?? "";
    if (/^obsidian:\/\/open\?vault=[^&\s]+&file=[^&\s]+$/.test(uri))
      return (
        <a href={uri} rel="noreferrer">
          在 Obsidian 打开 ↗
        </a>
      );
  }
  if (!row.target) return null;
  if (row.kind === "note") return <Link to={"/notes?note=" + row.target}>查看项目资料 ↗</Link>;
  if (row.kind === "rss") return <Link to={"/reading?article=" + row.target}>阅读原文 ↗</Link>;
  return null;
}
export function LearningSources({ question }: { question: number }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [q, filter] = useState("");
  const store = useWritingDraft<Draft>("learning-reference");
  const key = String(question);
  const [draft, setDraft] = useState<Draft>(() => store.read(key) ?? { context: "" });
  const source = draft.source;
  const qc = useQueryClient();
  const url = "/tasks/learning/" + question + "/sources";
  const query = useQuery({
    queryKey: ["learning-sources", question, q],
    queryFn: () => api.get<{ saved: Saved[]; choices: Local[] }>(url + "?q=" + encodeURIComponent(q)),
    enabled: open,
    staleTime: 0,
  });
  const choices = query.data?.choices ?? [];
  const selected = source && source.kind !== "obsidian" ? source : null;
  const hidden = selected && !choices.some((c) => keyOf(c) === keyOf(selected));
  function change(value: Draft) {
    setDraft(value);
    store.write(key, value);
  }
  const save = useMutation({
    mutationFn: () => api.post(url, draft),
    onSuccess: async () => {
      store.write(key);
      setDraft({ context: "" });
      toast.success("已保存引用");
      await Promise.all(
        [["learning-sources", question], ["notes"], ["note-tags"], ["entity-links"], ["search"]].map((queryKey) =>
          qc.invalidateQueries({ queryKey }),
        ),
      );
    },
    onError: (e: Error) => {
      toast.error(e.message);
      void query.refetch();
    },
  });
  const stale = selected && choices.some((c) => keyOf(c) === keyOf(selected) && c.version !== selected.version);
  const blocked =
    !source ||
    stale ||
    save.isPending ||
    !query.isSuccess ||
    (source.kind === "obsidian" && (!source.file.trim() || !source.vault.trim()));
  function submit() {
    if (!blocked) save.mutate();
  }
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)} className="plan-fold">
      <summary>参考资料{draft.source || draft.context ? " · 草稿" : ""}</summary>
      {open && (
        <div className="desk-stack min-w-0">
          {query.isError ? <QueryError retry={query.refetch} /> : !query.data ? <small>读取中…</small> : null}
          {query.data?.saved.map((row) => (
            <details key={row.id}>
              <summary className="break-all">{row.title}</summary>
              <p className="break-all whitespace-pre-wrap">{row.body}</p>
              <Original row={row} />
            </details>
          ))}
          <fieldset
            disabled={save.isPending}
            className="desk-stack plan-form min-w-0"
            onKeyDown={(e) => {
              e.stopPropagation();
              saveShortcut(e, submit);
            }}
          >
            <div className="flex gap-1 min-w-0">
              <TextInput
                aria-label="搜索参考资料"
                placeholder="项目资料或 RSS 标题"
                value={search}
                maxLength={120}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    filter(search.trim());
                  }
                }}
              />
              <Button size="sm" onClick={() => filter(search.trim())}>
                搜索
              </Button>
            </div>
            <select
              className="w-full min-w-0"
              aria-label="选择引用来源"
              value={selected ? keyOf(selected) : (source?.kind ?? "")}
              onChange={(e) =>
                change({
                  ...draft,
                  source:
                    e.target.value === "obsidian"
                      ? { kind: "obsidian", vault: readLocal("obsidian.vault", ""), file: "" }
                      : choices.find((c) => keyOf(c) === e.target.value),
                })
              }
            >
              <option value="">选择来源</option>
              <option value="obsidian">Obsidian 库内笔记</option>
              {hidden && selected && <option value={keyOf(selected)}>{label(selected)}</option>}
              {choices.map((c) => (
                <option key={keyOf(c)} value={keyOf(c)}>
                  {label(c)}
                </option>
              ))}
            </select>
            {stale && selected && (
              <Button
                size="sm"
                onClick={() => change({ ...draft, source: choices.find((c) => keyOf(c) === keyOf(selected)) })}
              >
                来源已更改 · 确认使用当前版本
              </Button>
            )}
            {source?.kind === "obsidian" && (
              <>
                <TextInput
                  aria-label="Obsidian 库名"
                  placeholder="库名"
                  maxLength={400}
                  value={source.vault}
                  onChange={(e) => change({ ...draft, source: { ...source, vault: e.target.value } })}
                />
                <TextInput
                  aria-label="笔记在库中的相对路径"
                  placeholder="项目/实验记录.md"
                  maxLength={400}
                  value={source.file}
                  onChange={(e) => change({ ...draft, source: { ...source, file: e.target.value } })}
                />
                <small>仅保存库名和路径。点击链接时才打开 Obsidian。</small>
              </>
            )}
            <Textarea
              aria-label="引用说明"
              placeholder="这份资料能帮我解决什么？"
              value={draft.context}
              maxLength={500}
              onChange={(e) => change({ ...draft, context: e.target.value })}
            />
            <div className="desk-tools">
              <Button size="sm" disabled={!!blocked} onClick={submit}>
                添加引用
              </Button>
              {store.status(key, () => setDraft({ context: "" }))}
            </div>
          </fieldset>
        </div>
      )}
    </details>
  );
}

import { LearningSchedule } from "../project/LearningSchedule";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { saveShortcut, useWritingDraft } from "../../hooks/useWritingDraft";
import { Button } from "../ui";
import { QueryError } from "../ui/query-error";
import { Textarea } from "../ui/fields";

type RecordRow = { id: number; createdAt: string; body: string };
type Comparison = {
  day: string;
  question: number;
  due: boolean;
  missing: number;
  version: string;
  task: { id: number; dueDay: string | null; doneAt: string | null } | null;
  entries: (RecordRow & { label: string; previous: boolean })[];
  results: RecordRow[];
};
type Draft = { version: string; observation: string; decision: string; evidence: number[] };
const choices = ["保留方法", "继续试验", "寻求帮助", "放弃目标"];
export function TrialReview({ id }: { id: number }) {
  const key = String(id);
  const storage = useWritingDraft<Draft>("trial-verdict");
  const [draft, setDraft] = useState(() => storage.read(key));
  const path = "/reports/trials/" + id;
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["reports", "trial", id],
    queryFn: () => api.get<Comparison>(path),
    staleTime: 0,
  });
  const save = useMutation({
    mutationFn: (value: Draft) => api.post(path, value),
    onSuccess: async () => {
      setDraft(undefined);
      storage.write(key);
      toast.success("已保存结论，目标与待办保持不变");
      await Promise.all(
        ["reports", "notes", "note-tags", "search", "entity-links"].map((k) =>
          qc.invalidateQueries({ queryKey: [k] }),
        ),
      );
    },
    onError: (e: Error) => {
      toast.error(e.message);
      void query.refetch();
    },
  });
  if (query.isError && !query.data) return <QueryError retry={query.refetch} />;
  const data = query.data;
  if (!data) return <small>读取试验证据…</small>;
  const value = draft ?? { version: data.version, decision: "", observation: "", evidence: [] as number[] };
  function edit(patch: Partial<Draft>) {
    const next = { ...value, ...patch };
    setDraft(next);
    storage.write(key, next);
  }
  const stale = value.version !== data.version;
  const blocked =
    !data.due ||
    query.isFetching ||
    query.isError ||
    save.isPending ||
    stale ||
    !value.decision ||
    !value.observation.trim();
  function submit() {
    if (!blocked) save.mutate(value);
  }
  const after = data.entries.filter((e) => !e.previous);
  return (
    <section className="desk-stack min-w-0 border-t py-3" aria-label="验证改进试验">
      <div className="desk-tools">
        <strong>验证 · {data.day}</strong>
        {data.task ? (
          <Link to={"/tasks?focusTask=" + data.task.id}>
            {data.task.doneAt ? "待办已完成" : "待办未完成"}
            {data.task.dueDay !== data.day ? " · " + (data.task.dueDay ?? "未排期") : ""} ↗
          </Link>
        ) : (
          <small>未找到验证待办</small>
        )}
        <Button size="sm" disabled={query.isFetching || save.isPending} onClick={() => void query.refetch()}>
          刷新证据
        </Button>
      </div>
      {query.isError && <QueryError retry={query.refetch} />}
      {data.missing > 0 && <small role="alert">{data.missing} 条原始记录不可用，请参考上方试验摘要。</small>}
      <fieldset
        className="desk-stack min-w-0 plan-form"
        disabled={save.isPending}
        onKeyDown={(e) => {
          e.stopPropagation();
          saveShortcut(e, submit);
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {[true, false].map((previous) => {
            const rows = previous ? data.entries.filter((e) => e.previous) : after;
            return (
              <div key={String(previous)} className="min-w-0">
                <strong>
                  {previous ? "提出时" : "提出后"} · {rows.length}
                </strong>
                {!rows.length && <p className="card-meta">暂无记录</p>}
                <div className="max-h-64 overflow-auto">
                  {rows.map((e) => (
                    <div key={e.id} className="py-1 break-all">
                      {!previous && data.due && (
                        <label>
                          <input
                            type="checkbox"
                            disabled={stale || (!value.evidence.includes(e.id) && value.evidence.length >= 20)}
                            checked={value.evidence.includes(e.id)}
                            onChange={(ev) =>
                              edit({
                                evidence: ev.target.checked
                                  ? [...value.evidence, e.id]
                                  : value.evidence.filter((i) => i !== e.id),
                              })
                            }
                          />{" "}
                          引用 #{e.id}{" "}
                        </label>
                      )}
                      <Link to={"/notes?note=" + e.id}>
                        {e.label} · {new Date(e.createdAt).toLocaleDateString()} ↗
                      </Link>
                      <p className="whitespace-pre-wrap">{e.body}</p>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        {data.results.map((r, i) => (
          <details key={r.id}>
            <summary>
              {i === 0 ? "最近结论" : "历史结论"} · {new Date(r.createdAt).toLocaleString()}
            </summary>
            <p className="whitespace-pre-wrap break-all">{r.body}</p>
            <Link to={"/notes?note=" + r.id}>查看结论原文 ↗</Link>
            {i === 0 && <LearningSchedule question={data.question} verdictId={r.id} />}
          </details>
        ))}
        {!data.due ? (
          <small>到原定验证日后可记录结论。勾选待办不代表试验有效。</small>
        ) : (
          <>
            <select
              aria-label="验证决定"
              value={value.decision}
              onChange={(e) => edit({ decision: e.target.value })}
            >
              <option value="">选择下一步</option>
              {choices.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <Textarea
              aria-label="实际变化与决定依据"
              placeholder="和原先预期相比，发生了什么？为什么做这个决定？"
              value={value.observation}
              maxLength={1500}
              onChange={(e) => edit({ observation: e.target.value })}
            />
            <small>已引用 {value.evidence.length} / 20 条。只追加结论，不改变目标和待办。</small>
            {stale && (
              <div role="alert">
                证据或结论已更新。请核对原文，重新选择引用。
                <Button
                  size="sm"
                  disabled={query.isFetching || query.isError}
                  onClick={() => edit({ version: data.version, evidence: [] })}
                >
                  保留文字，重新选证据
                </Button>
              </div>
            )}
            <div className="desk-tools">
              <Button size="sm" disabled={blocked} onClick={submit}>
                {data.results.length ? "追加结论" : "保存验证结论"}
              </Button>
              {storage.status(key, () => setDraft(undefined))}
            </div>
          </>
        )}
      </fieldset>
    </section>
  );
}

export function VerdictAction({ trial, id }: { trial: number; id: number }) {
  const query = useQuery({
    queryKey: ["reports", "trial", trial],
    queryFn: () => api.get<Comparison>("/reports/trials/" + trial),
    staleTime: 0,
  });
  if (query.isError) return <QueryError retry={query.refetch} />;
  if (!query.data) return <small>读取验证结论…</small>;
  const current = query.data.results[0];
  if (!current) return null;
  if (current.id !== id) return <Link to={"/notes?note=" + current.id}>已有新结论，核对后安排下一步 →</Link>;
  return <LearningSchedule question={query.data.question} verdictId={id} />;
}

import { TrialForm } from "./planning/TrialForm";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { Button } from "./ui";
import { QueryError } from "./ui/query-error";

const outcomes = { blocked: "仍未完成", assisted: "借助帮助完成", independent: "独立完成" };
type Entry = {
  id: number;
  at: string;
  previous: boolean;
  kind: "attempt" | "feedback" | "resolution";
  assessment?: keyof typeof outcomes;
  preview: string;
};
type Question = {
  id: number;
  title: string;
  entries: Entry[];
  trials?: { id: number; day: string }[];
  version?: string;
};
type Props = { period: string; writable: boolean; disabled: boolean; expanded?: boolean; append?: (line: string) => void };
function summary(rows: Entry[]) {
  const attempts = rows.filter((r) => r.kind === "attempt");
  const count = (key: keyof typeof outcomes) => attempts.filter((r) => r.assessment === key).length;
  const parts = [attempts.length + " 次尝试"];
  for (const key of Object.keys(outcomes) as (keyof typeof outcomes)[]) {
    if (count(key)) parts.push(outcomes[key] + " " + count(key));
  }
  const unknown = attempts.filter((r) => !r.assessment).length;
  if (unknown) parts.push("未自评 " + unknown);
  const feedback = rows.filter((r) => r.kind === "feedback").length;
  if (feedback) parts.push("反馈 " + feedback);
  if (rows.some((r) => r.kind === "resolution")) parts.push("已记录解决办法");
  return parts.join(" · ");
}
function repeated(q: Question) {
  const blocked = q.entries.filter((e) => e.kind === "attempt" && e.assessment === "blocked");
  return blocked.some((e) => !e.previous) && blocked.length >= 2;
}
export function LearningReview({ period, writable, disabled, append, expanded = false }: Props) {
  const [open, setOpen] = useState(expanded);
  const [onlyRepeated, filter] = useState(false);
  const query = useQuery({
    queryKey: ["reports", "learning", period],
    queryFn: () => api.get<Question[]>("/reports/learning?period=" + encodeURIComponent(period)),
    enabled: open,
    staleTime: 0,
  });
  const rows = query.data ?? [];
  const visible = onlyRepeated ? rows.filter(repeated) : rows;
  return (
    <details className="panel panel-body-pad my-3" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer">学习回顾 · 尝试与反馈</summary>
      {open &&
        (query.isError ? (
          <QueryError retry={query.refetch} />
        ) : !query.data ? (
          <small>正在读取两周记录…</small>
        ) : !rows.length ? (
          <p>所选周没有尝试、反馈或解决记录。</p>
        ) : (
          <div className="desk-stack min-w-0 mt-2">
            <div className="desk-tools">
              <label>
                <input type="checkbox" checked={onlyRepeated} onChange={(e) => filter(e.target.checked)} />{" "}
                仅看多次未完成（{rows.filter(repeated).length}）
              </label>
              <Button size="sm" onClick={() => setOpen(false)}>
                暂不分析
              </Button>
            </div>
            <small>同一问题在两周内至少两次自评仍未完成，且本周至少一次。未自评和借助帮助完成分开统计。</small>
            {visible.map((q) => {
              const current = q.entries.filter((e) => !e.previous);
              const prior = q.entries.filter((e) => e.previous);
              const line =
                "学习问题 #" +
                q.id +
                " · " +
                q.title +
                " ｜ 上周 " +
                summary(prior) +
                " ｜ 本周 " +
                summary(current) +
                " ｜ 本周记录 " +
                current.map((e) => "#" + e.id).join("、");
              return (
                <details key={q.id} className="min-w-0 break-words">
                  <summary>
                    {repeated(q) ? "多次未完成 · " : ""}
                    {q.title} #{q.id} · {summary(current)}
                  </summary>
                  <div className="desk-stack py-2">
                    <small>上周 · {summary(prior)}</small>
                    <small>本周 · {summary(current)}</small>
                    <div className="max-h-64 overflow-auto">
                      {q.entries.map((e) => (
                        <div className="my-2" key={e.id}>
                          <Link to={"/notes?note=" + e.id}>
                            {e.previous ? "上周" : "本周"} · {new Date(e.at).toLocaleDateString()} ·{" "}
                            {e.kind === "attempt"
                              ? e.assessment
                                ? outcomes[e.assessment]
                                : "尝试未自评"
                              : e.kind === "feedback"
                                ? "反馈"
                                : "解决办法"}{" "}
                            #{e.id} ↗
                          </Link>
                          <p className="whitespace-pre-wrap break-all">{e.preview}</p>
                        </div>
                      ))}
                    </div>
                    <div className="desk-tools">
                      <Link to={"/notes?note=" + q.id}>查看学习问题 ↗</Link>
                      {writable && append && (
                        <Button size="sm" disabled={disabled || query.isFetching} onClick={() => append(line)}>
                          引用到复盘，写下判断
                        </Button>
                      )}
                    </div>
                    {q.trials?.map((t) => (
                      <Link key={t.id} to={"/notes?note=" + t.id}>
                        改进试验 #{t.id} · {t.day} 验证 ↗
                      </Link>
                    ))}
                    {writable && q.version && (
                      <TrialForm
                        question={q.id}
                        version={q.version}
                        period={period}
                        disabled={disabled || query.isFetching}
                      />
                    )}
                  </div>
                </details>
              );
            })}
          </div>
        ))}
    </details>
  );
}

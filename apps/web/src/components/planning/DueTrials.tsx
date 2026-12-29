import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { QueryError } from "../ui/query-error";

type Trial = {
  id: number;
  title: string;
  week: string;
  due: string;
  result: { id: number; title: string; day: string } | null;
};
export function DueTrials({ period, current }: { period: string; current: boolean }) {
  const query = useQuery({
    queryKey: ["reports", "due-trials", period],
    queryFn: () =>
      api.get<{ asOf: string; items: Trial[] }>("/reports/trials?period=" + encodeURIComponent(period)),
    staleTime: 0,
  });
  if (query.isError) return <QueryError retry={query.refetch} />;
  if (!query.data?.items.length) return null;
  const { items, asOf } = query.data;
  const pending = items.filter((t) => !t.result);
  const done = items.filter((t) => t.result);
  return (
    <section aria-label="试验验证" className="panel panel-body-pad my-3 min-w-0">
      <div className="desk-tools">
        <strong>待验证 {pending.length}</strong>
        <small>截至 {asOf} · 以原定日期和已保存结论为准</small>
      </div>
      {pending.length > 0 && (
        <ul className="max-h-60 overflow-auto divide-y">
          {pending.map((t) => (
            <li key={t.id} className="py-2 break-all">
              <div className="card-meta">
                {t.week} 提出 · {t.due} 到期 · 试验 #{t.id}
              </div>
              <Link to={"/notes?note=" + t.id}>
                {t.title} · {current ? "去验证" : "查看原试验"} ↗
              </Link>
            </li>
          ))}
        </ul>
      )}
      {done.length > 0 && (
        <details className="plan-fold">
          <summary>本周已记录结论 · {done.length}</summary>
          <ul className="max-h-60 overflow-auto divide-y">
            {done.map(
              (t) =>
                t.result && (
                  <li key={t.id} className="grid gap-1 py-2 break-all">
                    <Link to={"/notes?note=" + t.id}>{t.title} ↗</Link>
                    <Link to={"/notes?note=" + t.result.id}>
                      {t.result.day} · {t.result.title} ↗
                    </Link>
                  </li>
                ),
            )}
          </ul>
        </details>
      )}
    </section>
  );
}

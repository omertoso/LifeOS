import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import type { Goal, Project } from "../../lib/types";
import { Button } from "../ui";
import { QueryError } from "../ui/query-error";

type Decision = {
  id: number;
  title: string;
  period: string;
  goalId: number | null;
  projectId: number | null;
  createdAt: string;
};
type Props = { goals?: Goal[]; projects?: Project[]; year: string; q: number };

export function AnnualCommitments({ goals, projects, year, q }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <details className="plan-fold my-3" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>年度项目 · 按承诺季度查看</summary>
      {open && <Index key={year + "/" + q} goals={goals} projects={projects} year={year} q={q} />}
    </details>
  );
}

function Index({ goals, projects, year, q }: Props) {
  const [selected, setSelected] = useState(year);
  const [quarter, setQuarter] = useState(q);
  const query = useQuery({
    queryKey: ["goal-commitments", "annual"],
    queryFn: () => api.get<Decision[]>("/goals/commitments"),
    staleTime: 0,
  });
  if (query.isError) return <QueryError retry={query.refetch} />;
  if (!query.data) return <p role="status">读取季度决定…</p>;
  if (!query.data.length) return <p className="card-meta">在关键结果下展开「季度项目」，记录第一次决定。</p>;
  const years = [...new Set(query.data.map((n) => n.period.slice(0, 4)))].sort().reverse();
  const active = selected || years[0]!;
  const rows = query.data.filter(
    (n) => n.period.startsWith(active + "-") && (!quarter || n.period.endsWith("Q" + quarter)),
  );
  const byGoal = new Map(goals?.map((g) => [g.id, g]));
  const byProject = new Map(projects?.map((p) => [p.id, p]));
  const periods = [...new Set(rows.map((n) => n.period))].sort();
  return (
    <div className="desk-stack min-w-0">
      <div className="filter-bar">
        <select aria-label="项目承诺年度" value={active} onChange={(e) => setSelected(e.target.value)}>
          {[...new Set([...years, active])]
            .sort()
            .reverse()
            .map((y) => (
              <option key={y} value={y}>
                {y} 年
              </option>
            ))}
        </select>
        {[0, 1, 2, 3, 4].map((n) => (
          <Button
            size="sm"
            key={n}
            aria-pressed={quarter === n}
            variant={quarter === n ? "primary" : undefined}
            onClick={() => setQuarter(n)}
          >
            {n ? "Q" + n : "全年"}
          </Button>
        ))}
      </div>
      <p className="card-meta" role="status">
        {rows.length
          ? rows.length + " 条决定 · 各项目在每个 KR 下每季只显示最后一次，含已归档结果"
          : "所选时段没有季度决定"}
      </p>
      {periods.map((period) => (
        <section key={period}>
          <h3>{period}</h3>
          <ul className="divide-y">
            {rows
              .filter((n) => n.period === period)
              .map((n) => {
                const g = n.goalId ? byGoal.get(n.goalId) : undefined;
                const p = n.projectId ? byProject.get(n.projectId) : undefined;
                return (
                  <li key={n.id} className="py-2 break-words">
                    <Link to={"/notes?note=" + n.id}>{n.title} ↗</Link>
                    <div className="card-meta flex flex-wrap gap-2">
                      <time dateTime={n.createdAt}>{new Date(n.createdAt).toLocaleDateString()}</time>
                      {g ? (
                        <Link to={"/goals?focus=" + g.id}>
                          KR #{g.id} · {g.title}
                          {g.stage === "archived" ? "（已归档）" : ""}
                        </Link>
                      ) : (
                        <span>KR {n.goalId ? "#" + n.goalId : "关联已移除"}</span>
                      )}
                      {p ? (
                        <Link to={"/projects/" + p.id}>
                          项目 #{p.id} · {p.name}
                        </Link>
                      ) : (
                        <span>项目 {n.projectId ? "#" + n.projectId : "关联已移除"}</span>
                      )}
                    </div>
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
    </div>
  );
}

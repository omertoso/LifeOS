import { QuarterEvidence } from "./planning/QuarterEvidence";
import { ResolveObstacle } from "./planning/ResolveObstacle";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { QueryError } from "./ui/query-error";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Bar, Button, Panel, Segmented } from "./ui";
import { duration } from "../lib/duration";
import type { WeeklyReport } from "../lib/types";
import "../styles/review.css";

const kinds = { task: "任务", note: "笔记", goal: "OKR", focus: "专注" };
export function ReviewTimeline({
  activity,
  report,
  previous,
  append,
  disabled,
}: {
  report: WeeklyReport;
  previous: string;
  activity: WeeklyReport["activity"];
  append: (line: string) => void;
  disabled: boolean;
}) {
  const [filter, set] = useState("all");
  const [compare, toggle] = useState(false);
  const prior = useQuery({
    queryKey: ["reports", report.kind, previous],
    queryFn: () => api.get<WeeklyReport>(`/reports?kind=${report.kind}&period=${previous}`),
    enabled: compare,
  });
  const events = activity.events.filter((e) => filter === "all" || e.kind === filter);
  return (
    <section className="review-timeline">
      {activity.quarter && <QuarterEvidence period={report.periodKey} key={report.periodKey} rows={activity.quarter} disabled={disabled} append={append}/>}
      {!!activity.results?.length && (
        <div style={{ gridColumn: "1 / -1", minWidth: 0 }}>
          <Panel title="结果复盘" count={activity.results.length}>
            {activity.results.map(result => (
              <details key={result.id} className="py-2 break-all" data-result={result.id}>
                <summary className="cursor-pointer">
                  {result.title}　{result.records.some(r=>r.kind==="confirm") ? "本期已确认" :
                    result.records.some(r=>r.kind==="work" || r.kind==="feedback") ? "本期有证据" : "本期暂无作品或反馈"}
                </summary>
                <div className="grid gap-4 py-3 md:grid-cols-3">
                  <div>
                    <strong>原计划</strong>
                    <p className="whitespace-pre-wrap">{result.plan.replaceAll("\n\n","\n")}</p>
                  </div>
                  {["交付与反馈", "卡点与解决办法"].map((title, i) => {
                    const rows = result.records.filter(r => (r.kind === "obstacle" || r.kind === "resolution") === (i === 1));
                    return <div key={title} className="flex flex-col gap-2">
                      <strong>{title}</strong>
                      {!rows.length && <small>暂无记录</small>}
                      {rows.map(r => <div key={r.id} className="grid justify-items-start gap-1"><Link to={"/notes?note=" + r.id}>
                        {r.kind==="obstacle" ? (r.resolved ? "已解决 · " : r.carried ? "往期未解 · " : "待处理 · ") :
                          r.kind==="resolution" ? "解决办法 · " : r.kind==="feedback"?"反馈 · ":r.kind==="work"?"作品 · ":""}{r.text} ↗
                      </Link>
                      {r.kind === "obstacle" && !result.archived && report.periodKey === report.currentPeriod &&
                        <ResolveObstacle goal={result.id} obstacle={r.id} label={r.text} resolved={!!r.resolved}/>}
                      </div>)}
                    </div>;
                  })}
                </div>
                <div className="desk-tools">
                  <Link to={"/goals?focus="+result.id}>核对目标 →</Link>
                  {result.projects.map(p => <Link key={p.id} to={"/projects/"+p.id}>当前项目 · {p.name} →</Link>)}
                </div>
              </details>
            ))}
          </Panel>
        </div>
      )}
      {!!activity.projects?.length && (
        <div style={{ gridColumn: "1 / -1", minWidth: 0 }}>
          <Panel title="项目交付与 KR 变化" count={activity.projects.length}>
            <small>按当前关联展示，同一 KR 可出现在多个项目下，总量只计一次。</small>
            {activity.projects.map(p => (
              <details key={p.id} className="py-2 break-all">
                <summary className="cursor-pointer">
                  {p.name}　完成 {p.tasks.length} 项 · 关联 KR 变化 {p.goals.length} 项
                </summary>
                <div className="grid gap-2 py-2 pl-4">
                  {p.tasks.map(t => <Link key={t.id} to={"/tasks?focusTask=" + t.id}>完成 · {t.title}</Link>)}
                  {p.goals.map(g => <Link key={g.id} to={"/goals?focus=" + g.id}>
                    KR · {g.title}　{g.delta > 0 ? "+" : ""}{g.delta}
                  </Link>)}
                  <Link to={"/projects/" + p.id}>打开项目 →</Link>
                </div>
              </details>
            ))}
          </Panel>
        </div>
      )}
      <Panel title="个人时间线" count={events.length}>
        <div className="desk-tools">
          <Button size="sm" aria-expanded={compare} onClick={() => toggle(!compare)}>
            {compare ? "收起对比" : "对比上期"}
          </Button>
          {compare &&
            (prior.isError ? (
              <QueryError retry={prior.refetch} />
            ) : prior.data ? (
              <small>
                上期 {previous} → 本期 {report.periodKey}　任务完成 {prior.data.tasks.done} → {report.tasks.done}
                　专注 {duration(prior.data.activity.seconds)} → {duration(activity.seconds)}　习惯打卡{" "}
                {prior.data.habits.checkCount} → {report.habits.checkCount}　新增笔记 {prior.data.notes.created} →{" "}
                {report.notes.created}
              </small>
            ) : (
              <small>加载上期…</small>
            ))}
        </div>
        <div className="review-filter">
          <Segmented
            value={filter}
            onChange={set}
            options={[
              { label: "全部", value: "all" },
              ...Object.entries(kinds).map(([value, label]) => ({ value, label })),
            ]}
          />
        </div>
        <div className="review-events" tabIndex={0} role="region" aria-label="本期记录">
          {!events.length && <p className="card-meta">本期暂无匹配记录</p>}
          {events.map((e, i) => {
            const label = kinds[e.kind],
              stamp = e.at.slice(5, 16).replace("T", " ");
            const score = e.measurement;
            const detail = e.title + (e.seconds ? " · " + duration(e.seconds) : "") +
              (score ? ` · 累计 ${score.value}/${score.currentTarget}${score.unit ? " " + score.unit : ""}（当前目标）` : "");
            return (
              <div className="review-event" key={e.route + e.at + i}>
                <Link to={e.route}>
                  <small>
                    {stamp}　{label}
                  </small>
                  <span>{detail}</span>
                </Link>
                <Button
                  size="sm"
                  ariaLabel={"引用到复盘 " + e.title}
                  disabled={disabled}
                  onClick={() => append("- " + stamp + " · " + label + " · " + detail)}
                >
                  引用
                </Button>
              </div>
            );
          })}
        </div>
      </Panel>
      <Panel title="领域专注" count={duration(activity.seconds)}>
        <div className="review-breakdown">
          {activity.areas.map((a) => (
            <div key={a.id}>
              <div>
                {a.id > 0 ? <Link to={"/areas?area=" + a.id}>{a.title}</Link> : <span>{a.title}</span>}
                <span>{duration(a.seconds)}</span>
              </div>
              <Bar value={a.seconds / activity.seconds} />
            </div>
          ))}
          <small>{activity.seconds ? "按开始日统计，共享记录仅计一次" : "本期还没有保存的专注记录"}</small>
        </div>
      </Panel>
    </section>
  );
}

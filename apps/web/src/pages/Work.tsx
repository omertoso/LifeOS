import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "../lib/api";

import { Button, Panel, Bar } from "../components/ui";
import { QueryError } from "../components/ui/query-error";
import { PauseProject } from "../components/project/PauseProject";
import { WeekCapacity, savedCapacity } from "../components/planning/WeekCapacity";
import { useDesk } from "../components/workbench/context";
import {
  Workspace,
  type WorkData,
  useSetting,
  useAreas,
  time,
  during,
  seconds,
  planned,
  goalProjects,
  progress,
  priorities,
} from "./workData";

export function Week() {
  return (
    <Workspace
      title="本周"
      actions={
        <>
          <Button asChild>
            <Link to="/reports">周期复盘</Link>
          </Button>
          <Button variant="primary" asChild>
            <Link to="/projects?schedule=all">安排任务</Link>
          </Button>
        </>
      }
    >
      {(d) => <WeekView key={d.monday} d={d} />}
    </Workspace>
  );
}
function WeekView({ d }: { d: WorkData }) {
  const [ids, save] = useSetting<number[]>("week.goals." + d.monday, []);
  const selected = ids.filter((id) => d.goals.some((g) => g.id === id));
  const { focus } = useDesk();
  const areas = useAreas();
  const tasks = d.tasks.filter((t) => during(t.dueDay, d));
  const [showAll, toggle] = useState(false);
  const chosen = new Set(selected.flatMap((id) => goalProjects(d, id)));
  const open = tasks
    .filter((t) => !t.doneAt)
    .sort((a, b) => Number(chosen.has(b.projectId ?? 0)) - Number(chosen.has(a.projectId ?? 0)));
  const worked = seconds(d.sessions.filter((s) => during(s.day, d)));
  const [available, setCapacity] = useState(() => savedCapacity(d.monday));
  const left = available === null ? null : available - planned(tasks);
  const idle = d.projects.filter((p) => p.status === "active" && (p.attention?.idleDays ?? 0) >= 7);
  return (
    <>
      <section className="flow-band week-band">
        <div>
          <strong>
            {d.monday.slice(5)} — {d.sunday.slice(5)}
          </strong>
          <p>
            已完成 {tasks.length - open.length} / {tasks.length} 项
          </p>
        </div>
        <div>
          <small>任务预算</small>
          <b>{time(planned(tasks) * 60)}</b>
        </div>
        <div>
          <small>实际专注</small>
          <b>{time(worked)}</b>
        </div>
        <div>
          <small>{left != null && left < 0 ? "超出容量" : "剩余容量"}</small>
          <b>{left == null ? "待设置" : time(Math.abs(left) * 60)}</b>
        </div>
      </section>
      <div className="flow-columns">
        <Panel title="本周重要结果" count={selected.length + " / 3"} bodyClassName="flow-list">
          {selected.map((id) => {
            const goal = d.goals.find((g) => g.id === id)!;
            return (
              <div key={id}>
                <Link to={"/goals?focus=" + id}>
                  {goal.title}
                  <small>{progress(goal)}</small>
                </Link>
                <Button size="sm" onClick={() => save(selected.filter((k) => k !== id))}>
                  移出本周
                </Button>
              </div>
            );
          })}
          {selected.length < 3 && (
            <select
              aria-label="加入本周重点"
              value=""
              onChange={(e) => save([...selected, Number(e.target.value)])}
            >
              <option disabled value="">
                选择一个活跃的关键结果
              </option>
              {d.goals
                .filter((g) => g.stage === "active" && !selected.includes(g.id))
                .map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.title}
                  </option>
                ))}
            </select>
          )}
          <Link to="/goals">管理 OKR →</Link>
        </Panel>
        <Panel title="需要处理" bodyClassName="flow-list">
          <Link to="/bottlenecks">{open.filter((t) => t.blocked).length} 项本周任务等待前置 →</Link>
          <Link to="/portfolio">{idle.length} 个项目一周未推进 →</Link>
          <Link to="/milestones">
            {
              d.projects.filter(
                (p) =>
                  p.status === "active" && p.attention?.nextMilestone && p.attention.nextMilestone <= d.sunday,
              ).length
            }{" "}
            个项目有里程碑本周到期或逾期 →
          </Link>
        </Panel>
      </div>
      {areas.isError ? (
        <QueryError retry={areas.refetch} />
      ) : (
        areas.data && <WeekCapacity onSaved={setCapacity} areas={areas.data} monday={d.monday} />
      )}
      <Panel title="接下来" count={open.length + " 项"} bodyClassName="flow-list">
        {!open.length && <Link to="/calendar?view=week">本周没有待办，前往日历排期 →</Link>}
        {open.slice(0, showAll ? undefined : 8).map((t) => (
          <div key={t.id}>
            <time>{t.dueDay?.slice(5)}</time>
            <Link to={"/tasks?focusTask=" + t.id}>
              {t.title}
              <small>
                {chosen.has(t.projectId ?? 0) ? "重点 · " : ""}
                {d.projects.find((p) => p.id === t.projectId)?.name}
              </small>
            </Link>
            {t.blocked ? (
              <Link to="/bottlenecks">受阻</Link>
            ) : (
              <Button size="sm" onClick={() => focus(t.id)}>
                专注
              </Button>
            )}
          </div>
        ))}
        {open.length > 8 && <Button onClick={() => toggle(!showAll)}>{showAll ? "收起" : "显示全部"}</Button>}
      </Panel>
      <small>按截止日在本周的末级任务估算，未设时长按 30 分钟计。重点与容量保存在本机。</small>
    </>
  );
}
export function Portfolio() {
  return (
    <Workspace
      title="项目组合"
      actions={
        <Button asChild>
          <Link to="/projects">全部项目 →</Link>
        </Button>
      }
    >
      {(d) => <PortfolioView d={d} />}
    </Workspace>
  );
}
function PortfolioView({ d }: { d: WorkData }) {
  const [order, set] = useSetting<number[]>("portfolio.order", []);
  const [pause, ask] = useState<number>();
  const qc = useQueryClient();
  const status = useMutation({
    mutationFn: ({ id, keep }: { id: number; keep?: number[] }) =>
      api.patch("/projects/" + id, keep ? { status: "paused", holdTaskIds: keep } : { status: "active" }),
    onSuccess: async () => {
      ask(undefined);
      await Promise.all(
        ["projects", "project-detail", "tasks", "overview", "notes"].map((key) =>
          qc.invalidateQueries({ queryKey: [key] }),
        ),
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const rows = d.projects
    .filter((p) => ["idea", "active", "paused"].includes(p.status))
    .sort((a, b) => (order.indexOf(a.id) + 1 || Infinity) - (order.indexOf(b.id) + 1 || Infinity));
  function move(i: number, offset: number) {
    const next = rows.map((p) => p.id);
    next.splice(i + offset, 0, ...next.splice(i, 1));
    set(next);
  }
  return (
    <>
      <Panel
        title="投入顺序"
        count={rows.filter((p) => p.status === "active").length + " 个进行中"}
        bodyClassName="flow-list"
      >
        {!rows.length && <Link to="/projects?create=1">创建项目 →</Link>}
        {rows.map((p, i) => (
          <div key={p.id}>
            <span>{i + 1}</span>
            <Link to={"/projects/" + p.id}>
              {p.name}
              <small>
                {p.progress}% · {p.attention?.blocked ?? 0} 项受阻 · 本周{" "}
                {time(seconds(d.sessions.filter((s) => during(s.day, d) && s.projects.includes(p.id))))}
              </small>
            </Link>
            <Button size="sm" ariaLabel={"上移" + p.name} disabled={!i} onClick={() => move(i, -1)}>
              ↑
            </Button>
            <Button
              size="sm"
              ariaLabel={"下移" + p.name}
              disabled={i === rows.length - 1}
              onClick={() => move(i, 1)}
            >
              ↓
            </Button>
            <Button
              size="sm"
              disabled={status.isPending}
              onClick={() => (p.status === "active" ? ask(p.id) : status.mutate({ id: p.id }))}
            >
              {p.status === "active" ? "暂停" : p.status === "paused" ? "恢复" : "启动"}
            </Button>
          </div>
        ))}
      </Panel>
      <small>投入顺序保存在本机。暂停时可选择保留硬截止日。</small>
      {pause && (
        <PauseProject
          projectId={pause}
          pending={status.isPending}
          cancel={() => ask(undefined)}
          accept={(keep) => status.mutate({ id: pause, keep })}
        />
      )}
      <Link to="/week">核对可用时间与项目取舍 →</Link>
    </>
  );
}
export function Investment() {
  return <Workspace title="时间投入">{(d) => <TimeView d={d} />}</Workspace>;
}
function TimeView({ d }: { d: WorkData }) {
  const [from, set] = useState(d.monday);
  const sessions = d.sessions.filter((s) => s.day >= from && s.day <= d.today);
  const total = seconds(sessions);
  const targets = new Set(priorities(d).flatMap((id) => goalProjects(d, id)));
  const ratio = (n: number) => (total ? Math.round((n / total) * 100) + "%" : "—");
  const rows = d.projects
    .map((p) => {
      const items = sessions.filter((s) => s.projects.includes(p.id));
      const goals = d.links.filter((l) => l.project === p.id).map((l) => l.goal);
      const proofs = d.events.filter(
        (e) =>
          e.day >= from &&
          ["work", "confirm"].includes(e.kind) &&
          (e.projects.includes(p.id) || items.some((s) => s.id === e.id)),
      );
      return { p, goals, spent: seconds(items), proofs };
    })
    .filter((r) => r.spent)
    .sort((a, b) => b.spent - a.spent);
  const work = seconds(sessions.filter((s) => s.learning));
  const scheduled = d.tasks.filter((t) => during(t.dueDay, d));
  const plannedSeconds = planned(scheduled) * 60;
  const actualSeconds = seconds(sessions.filter((s) => scheduled.some((t) => t.id === s.task)));
  const variance = actualSeconds - plannedSeconds;
  return (
    <>
      <div className="desk-tools">
        <label>
          统计起点{" "}
          <input
            type="date"
            value={from}
            max={d.today}
            onChange={(e) => {
              if (e.target.value && e.target.value <= d.today) set(e.target.value);
            }}
          />
        </label>
        <Button onClick={() => set(d.monday)}>本周</Button>
        <Button onClick={() => set(d.today.slice(0, 4) + "-01-01")}>今年</Button>
      </div>
      <section className="flow-band">
        <div>
          <small>总专注</small>
          <b>{time(total)}</b>
        </div>
        <div>
          <small>本周重点项目占比</small>
          <b>{ratio(seconds(sessions.filter((s) => s.projects.some((p) => targets.has(p)))))}</b>
        </div>
        <div>
          <small>单次 ≥ 45 分钟</small>
          <b>{time(seconds(sessions.filter((s) => s.seconds >= 2700)))}</b>
        </div>
        <div>
          <small>学习练习任务</small>
          <b>{ratio(work)}</b>
        </div>
      </section>
      {from === d.monday && (
        <p>
          本周到期任务估时 {time(plannedSeconds)} · 这些任务已专注 {time(actualSeconds)} ·{" "}
          {variance >= 0 ? "超出" : "剩余"} {time(Math.abs(variance))} · 未设时长按 30 分钟计
        </p>
      )}
      <Panel title="项目与结果" bodyClassName="flow-list">
        {rows.map(({ p, spent, proofs, goals }) => (
          <div key={p.id}>
            <Link to={"/projects/" + p.id}>
              {p.name}
              <small>
                {goals.length} 个关联目标 ·{" "}
                {proofs.length ? proofs.length + " 条直接交付证据" : "暂无直接交付证据"}
              </small>
              <Bar value={spent / total} />
            </Link>
            <b>
              {time(spent)} · {ratio(spent)}
            </b>
          </div>
        ))}
        {!total && <Link to="/">从今日任务开始专注 →</Link>}
        <span>未关联项目 {time(seconds(sessions.filter((s) => !s.projects.length)))}</span>
      </Panel>
      <Panel title="目标关联投入" bodyClassName="flow-list">
        {d.goals.map((g) => {
          const projects = goalProjects(d, g.id);
          const spent = seconds(sessions.filter((s) => s.projects.some((p) => projects.includes(p))));
          return (
            spent > 0 && (
              <div key={g.id}>
                <Link to={"/goals?focus=" + g.id}>{g.title}</Link>
                <b>{time(spent)}</b>
              </div>
            )
          );
        })}
        <small>按开始日期归集。跨目标项目可同时出现在多个目标中，总时长仅计一次。</small>
      </Panel>
    </>
  );
}
export function Balance() {
  return (
    <Workspace
      title="领域仪表盘"
      actions={
        <Button asChild>
          <Link to="/areas">管理领域 →</Link>
        </Button>
      }
    >
      {(d) => <Areas d={d} />}
    </Workspace>
  );
}
function Areas({ d }: { d: WorkData }) {
  const plans = useAreas();
  if (plans.isError) return <QueryError retry={plans.refetch} />;
  return (
    <>
      <small>本周按关联项目计算。多个领域共享的项目会在各自领域展示。</small>
      {!d.areas.length && <Link to="/areas">创建第一个领域 →</Link>}
      {d.areas.map((a) => {
        const goals = new Set([
          ...a.goals,
          ...d.links.filter((l) => a.projects.includes(l.project)).map((l) => l.goal),
        ]);
        const spent = seconds(
          d.sessions.filter((s) => during(s.day, d) && s.projects.some((p) => a.projects.includes(p))),
        );
        const plan = plans.data?.find((p) => p.id === a.id)?.allocation;
        const proof = d.events.filter(
          (e) =>
            during(e.day, d) &&
            ["work", "confirm", "resolution"].includes(e.kind) &&
            (goals.has(e.goal ?? 0) || e.projects.some((p) => a.projects.includes(p))),
        );
        return (
          <Panel key={a.id} title={a.title} bodyClassName="flow-list">
            <div>
              <Link to={"/areas?area=" + a.id}>
                {a.projects.length} 个项目 · {goals.size} 个目标 · {proof.length} 条成果 ↗
              </Link>
              <b>{time(spent)}</b>
            </div>
            {plan?.ideal != null ? (
              <>
                <Bar value={Math.min(1, spent / Math.max(1, plan.ideal * 60))} />
                <span>
                  理想 {time(plan.ideal * 60)} ·{" "}
                  {spent < (plan.floor ?? 0) * 60
                    ? "距保底还差 " + time((plan.floor ?? 0) * 60 - spent)
                    : "已达到保底"}
                </span>
              </>
            ) : (
              <Link to={"/areas?area=" + a.id}>设置本周投入 →</Link>
            )}
          </Panel>
        );
      })}
    </>
  );
}

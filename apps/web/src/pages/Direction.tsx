import {StrategyGraph} from "../components/planning/RelationMap";
import { readLocal } from "../lib/local";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useDesk } from "../components/workbench/context";
import { Panel, Button } from "../components/ui";
import { savedCapacity } from "../components/planning/WeekCapacity";
import { api } from "../lib/api";
import type { Note, Project } from "../lib/types";
import {
  Workspace,
  type WorkData,
  goalProjects,
  progress,
  priorities,
  planned,
  during,
  time,
  seconds,
  useSetting,
} from "./workData";

function risks(p: Project, d: WorkData) {
  const a = p.attention,
    open = d.actions.filter((t) => t.projectId === p.id);
  const late = open.filter((t) => t.dueDay && t.dueDay < d.today).length;
  return [
    p.dueDay && p.dueDay < d.today && "交付逾期",
    late && late + " 项逾期",
    a?.blocked && a.blocked + " 项受阻",
    a && a.idleDays >= 7 && a.idleDays + " 天未推进",
    !p.nextAction && !open.some((t) => !t.blocked) && "缺下一步",
    a?.nextMilestone && a.nextMilestone < d.today && "里程碑逾期",
  ].filter(Boolean);
}
export function Health() {
  return (
    <Workspace
      title="项目健康度"
      actions={
        <Button asChild>
          <Link to="/portfolio">调整组合</Link>
        </Button>
      }
    >
      {(d) => {
        const rows = d.projects
          .filter((p) => p.status === "active")
          .map((p) => ({
            p,
            w: risks(p, d),
            s: seconds(d.sessions.filter((s) => s.projects.includes(p.id))),
          }))
          .sort((a, b) => b.w.length - a.w.length);
        return (
          <Panel
            bodyClassName="studio-body"
            title="执行风险"
            count={rows.filter((r) => r.w.length).length + " 个需关注"}
          >
            {!rows.length && <Link to="/projects">暂无进行中项目，前往项目 →</Link>}
            {rows.map(({ p, w, s }) => (
              <div className="studio-row" key={p.id}>
                <div>
                  <Link to={"/projects/" + p.id}>{p.name} ↗</Link>
                  <p>
                    {p.taskDone} / {p.taskTotal} 任务 · {p.milestoneDone} / {p.milestoneTotal} 里程碑 · 投入{" "}
                    {time(s)}
                  </p>
                  <progress max={100} value={p.progress} />
                </div>
                <div className={w.length ? "text-yellow" : ""}>
                  {w.join(" · ") || "未发现风险"}
                  <p>{p.nextAction}</p>
                </div>
              </div>
            ))}
          </Panel>
        );
      }}
    </Workspace>
  );
}
export function Strategy() {
  const [period, selectPeriod] = useState("");
  const vision = useQuery({
    queryKey: ["notes", "vision"],
    queryFn: () => api.get<Note[]>("/notes?view=all&tag=人生蓝图&order=createdDesc"),
  });
  return (
    <Workspace
      title="战略地图"
      actions={
        <Button asChild>
          <Link to="/annual">年度规划</Link>
        </Button>
      }
    >
      {(d) => {
        const all = d.goals.filter((g) => g.stage === "active");
        const quarter = (day?: string | null) =>
          day ? day.slice(0, 4) + " Q" + Math.ceil(Number(day.slice(5, 7)) / 3) : "未定期限";
        const active = all.filter((g) => !period || quarter(g.deadline) === period);
        const free = d.projects.filter(
          (p) =>
            p.status === "active" &&
            !d.links.some((l) => l.project === p.id && all.some((g) => g.id === l.goal)),
        );
        return (
          <>
            <StrategyGraph d={d} ids={active.map(g=>g.id)}/>
            <Panel bodyClassName="studio-body" title="人生方向">
              <Link to="/vision">
                {vision.isError ? "打开人生蓝图重试" : vision.data?.[0]?.title || "规划三年愿景"} ↗
              </Link>
              <p className="whitespace-pre-wrap">{vision.data?.[0]?.body.slice(0, 360)}</p>
            </Panel>
            <Panel bodyClassName="studio-body" title="目标 → 项目 → 可执行任务" count={active.length + " 项"}>
              <div className="desk-tools">
                {["", ...new Set(all.map((g) => quarter(g.deadline)).sort())].map((x) => (
                  <Button key={x} aria-pressed={x === period} onClick={() => selectPeriod(x)}>
                    {x || "全部季度"}
                  </Button>
                ))}
              </div>
              {!active.length && <Link to="/goals">设置关键结果 →</Link>}
              {[...new Set(active.map((g) => g.objective || "独立目标"))].map((obj) => (
                <section key={obj} className="studio-tree">
                  <h3>{obj}</h3>
                  {active
                    .filter((g) => (g.objective || "独立目标") === obj)
                    .map((g) => {
                      const ids = goalProjects(d, g.id),
                        projects = d.projects.filter((p) => ids.includes(p.id));
                      const used = seconds(d.sessions.filter((s) => s.projects.some((i) => ids.includes(i))));
                      return (
                        <details key={g.id} open>
                          <summary>
                            {g.title} · {progress(g)} {g.deadline && " · " + g.deadline}
                            {!projects.length
                              ? " · 缺项目"
                              : !used
                                ? " · 暂无专注记录"
                                : used >= 36000 && g.progressValue === (g.baseline ?? 0)
                                  ? " · 检查投入成效"
                                  : ""}
                          </summary>
                          <Link to={"/goals?focus=" + g.id}>核对结果 ↗</Link>
                          {projects.map((p) => (
                            <details key={p.id}>
                              <summary>
                                {p.name} · {p.progress}% · {risks(p, d).join(" · ") || "查看行动"}
                              </summary>
                              <Link to={"/projects/" + p.id}>打开项目 ↗</Link>
                              {d.actions
                                .filter((t) => t.projectId === p.id)
                                .map((t) => (
                                  <Link className="block" key={t.id} to={"/tasks?focusTask=" + t.id}>
                                    {t.blocked ? "受阻 · " : ""}
                                    {t.title}
                                  </Link>
                                ))}
                            </details>
                          ))}
                        </details>
                      );
                    })}
                </section>
              ))}
            </Panel>
            <Panel bodyClassName="studio-body" title="未关联活跃目标的项目">
              {free.map((p) => (
                <div className="studio-row" key={p.id}>
                  <Link to={"/projects/" + p.id}>{p.name} ↗</Link>
                  {time(seconds(d.sessions.filter((s) => s.projects.includes(p.id))))}
                </div>
              ))}
              {!free.length && "没有待核对项目"}
            </Panel>
          </>
        );
      }}
    </Workspace>
  );
}
type View = { name: string; filter: string; sort: string; group: boolean };
export function Actions() {
  return (
    <Workspace
      title="行动驾驶舱"
      actions={
        <Button asChild>
          <Link to="/week">本周容量</Link>
        </Button>
      }
    >
      {(d) => <Queue d={d} />}
    </Workspace>
  );
}
function Queue({ d }: { d: WorkData }) {
  const { focus } = useDesk();
  const [views, save] = useSetting<View[]>("desk.views", []);
  const [view, set] = useState<View>({ name: "", filter: "全部", sort: "推荐", group: false });
  const budget = savedCapacity(d.monday);
  const remain =
    budget === null ? null : budget - planned(d.tasks.filter((t) => during(t.dueDay, d) && !t.doneAt));
  const estimates = readLocal<Record<number, number>>("planning.estimates", {});
  const chosen = priorities(d).flatMap((id) => goalProjects(d, id));
  const projects = new Map(d.projects.map((p) => [p.id, p]));
  type Action = WorkData["actions"][number];
  const important = (t: Action) => chosen.includes(t.projectId ?? 0);
  const urgent = (t: Action) => !!t.dueDay && t.dueDay <= d.today;
  const score = (t: Action) =>
    Number(urgent(t)) * 8 +
    Number(important(t)) * 4 +
    Number(t.stage === "doing") * 2 +
    Number(t.priority === "high");
  const rows = d.actions
    .filter((t) => !t.projectId || projects.get(t.projectId)?.status === "active")
    .filter(
      (t) =>
        view.filter === "全部" ||
        (view.filter === "本周重点"
          ? important(t)
          : view.filter === "到期"
            ? urgent(t)
            : view.filter === "受阻"
              ? t.blocked
              : !t.blocked),
    )
    .sort(
      (a, b) =>
        Number(a.blocked) - Number(b.blocked) ||
        (view.sort === "推荐"
          ? score(b) - score(a)
          : view.sort === "最短"
            ? (estimates[a.id] ?? 30) - (estimates[b.id] ?? 30)
            : 0) ||
        (a.dueDay ?? "9999").localeCompare(b.dueDay ?? "9999"),
    );
  const groups = new Map<number | null, Action[]>();
  for (const row of rows) {
    const id = view.group ? row.projectId : 0;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(row);
  }
  const next = rows.find((t) => !t.blocked);
  return (
    <>
      <Panel bodyClassName="studio-body" title="下一步">
        <div className="studio-row">
          <div>
            {next?.title || "没有可直接开始的任务"}
            <p>
              {next &&
                [
                  urgent(next) && "已到期",
                  important(next) && "本周重点",
                  next.stage === "doing" && "进行中",
                  next.priority === "high" && "高优先级",
                  (estimates[next.id] ?? 30) + " 分钟",
                ]
                  .filter(Boolean)
                  .join(" · ")}
            </p>
          </div>
          {next && (
            <Button variant="primary" onClick={() => focus(next.id)}>
              开始专注
            </Button>
          )}
        </div>
        <Link to="/week">
          {remain === null ? "设置本周容量" : "本周预算扣除未完成排期后 " + remain + " 分钟"}
        </Link>
      </Panel>
      <Panel bodyClassName="studio-body" title="智能视图" count={rows.length + " 项"}>
        <div className="desk-tools studio">
          {views.map((v) => (
            <Button key={v.name} onClick={() => set(v)}>
              {v.name}
            </Button>
          ))}
          <select
            aria-label="范围"
            value={view.filter}
            onChange={(e) => set({ ...view, filter: e.target.value })}
          >
            {["全部", "到期", "本周重点", "受阻", "可开始"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <select
            aria-label="排序"
            value={view.sort}
            onChange={(e) => set({ ...view, sort: e.target.value })}
          >
            {["推荐", "最短", "截止日期"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <label>
            <input
              type="checkbox"
              checked={view.group}
              onChange={(e) => set({ ...view, group: e.target.checked })}
            />
            按项目
          </label>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (view.name.trim()) save([...views.filter((x) => x.name !== view.name), view]);
            }}
          >
            <input
              placeholder="视图名称"
              maxLength={32}
              value={view.name}
              onChange={(e) => set({ ...view, name: e.target.value })}
            />
            <Button type="submit" disabled={!view.name.trim()}>
              保存视图
            </Button>
            {views.some((x) => x.name === view.name) && (
              <Button type="button" onClick={() => save(views.filter((x) => x.name !== view.name))}>
                移除
              </Button>
            )}
          </form>
        </div>
        {[...groups].map(([id, items]) => (
          <section key={id ?? "none"}>
            {view.group && <h3>{projects.get(id ?? 0)?.name || "未分配"}</h3>}
            {items.map((t) => (
              <div className="studio-row" key={t.id}>
                <Link to={"/tasks?focusTask=" + t.id}>{t.title}</Link>
                <small>
                  {t.dueDay ?? "未排期"} · {estimates[t.id] ?? 30} 分钟
                </small>
                {t.blocked ? (
                  <Link to="/bottlenecks">查看阻塞</Link>
                ) : (
                  <Button onClick={() => focus(t.id)}>专注</Button>
                )}
              </div>
            ))}
          </section>
        ))}
      </Panel>
    </>
  );
}

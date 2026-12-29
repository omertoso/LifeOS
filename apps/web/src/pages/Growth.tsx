import {SkillGraph} from "../components/planning/RelationMap";
import {Compose} from "./Studio"
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { localDay } from "@lifeos/shared";
import { api } from "../lib/api";
import { Workspace, type WorkData, type Entry, useRecord, label, note, time, seconds } from "./workData";
import { Panel, Button, Loading } from "../components/ui";
import { Textarea, TextInput } from "../components/ui/fields";
import { QueryError } from "../components/ui/query-error";
import { LearningSkills } from "../components/project/LearningSkills";
import { DecisionArchive } from "../components/planning/DecisionArchive";
import { useWritingDraft } from "../hooks/useWritingDraft";

type Attempt = { id: number; createdAt: string; assessment?: "independent" | "assisted" | "blocked" };
type Question = {
  id: number;
  title: string;
  project?: { id: number; name: string };
  links: { skill: number }[];
  attempts: Attempt[];
};
type SkillsData = { skills: { id: number; title: string; active: boolean }[]; questions: Question[] };
function useSkills() {
  return useQuery({
    queryKey: ["task-learning", "skills"],
    queryFn: () => api.get<SkillsData>("/tasks/learning/skills"),
  });
}
const assessment = { independent: "独立完成", assisted: "借助帮助完成", blocked: "仍有阻碍" };
function latest(questions: Question[]) {
  return questions
    .flatMap((q) => q.attempts)
    .filter((a) => a.assessment)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}
export function Skills() {
  const query = useSkills();
  const [name, set] = useState("");
  const record = useRecord(() => set(""));
  const groups = new Map<string, SkillsData["skills"]>();
  for (const skill of query.data?.skills ?? []) {
    if (!skill.active) continue;
    const parts = skill.title.split("/");
    const key = parts.length > 1 ? parts[0]! : "其他能力";
    groups.set(key, [...(groups.get(key) ?? []), skill]);
  }
  return (
    <Workspace
      title="能力地图"
      actions={
        <Button asChild>
          <Link to="/learning">安排练习 →</Link>
        </Button>
      }
    >
      {(d) => (
        <>
          <div className="desk-tools">
            <TextInput
              aria-label="能力名称"
              placeholder="方向 / 能力，例如 基础设施 / 虚拟化"
              maxLength={120}
              value={name}
              onChange={(e) => set(e.target.value)}
            />
            <Button
              disabled={
                !query.data ||
                !name.trim() ||
                record.isPending ||
                query.data.skills.some((s) => s.active && s.title === name.trim())
              }
              onClick={() => record.mutate({ kind: "能力", title: name.trim(), body: "", labels: ["能力方向"] })}
            >
              新增能力
            </Button>
          </div>
          {query.isError ? (
            <QueryError retry={query.refetch} />
          ) : !query.data ? (
            <Loading />
          ) : (
            <>
              <SkillGraph d={d} skills={query.data.skills}/>
              <small>状态取最近一次有自评的实践。打开学习问题可归类、添加资料、安排下一次验证。</small>
              {[...groups].map(([key, skills]) => (
                <Panel key={key} title={key} bodyClassName="flow-list">
                  {skills.map((s) => {
                    const rows = query.data.questions.filter((q) => q.links.some((l) => l.skill === s.id));
                    const last = latest(rows);
                    const profile=d.events.find(n=>n.kind==='能力'&&Number(label(n,'技能'))===s.id)
                    const prerequisite=profile&&query.data.skills.find(x=>x.id===Number(label(profile,'前置')))
                    return (
                      <details key={s.id} id={"skill-"+s.id}>
                        <summary>
                          {s.title
                            .split("/")
                            .slice(key === "其他能力" ? 0 : 1)
                            .join("/")}
                          　{last?.assessment ? assessment[last.assessment] : rows.length ? "待验证" : "未开始"} ·{" "}
                          {rows.length} 个问题
                        </summary>
                        <div className="flow-rows">
                          {profile&&<Link to={note(profile.id)}>自评 {label(profile,'当前等级')} → {label(profile,'期望等级')} · 前置 {prerequisite?.title||'无'} ↗</Link>}
                          <details><summary>更新能力与依赖</summary><Compose d={d} kind="能力" skill={s.id} skills={query.data.skills.filter(x=>x.active)}/></details>
                          {last && (
                            <Link to={note(last.id)}>上次验证 · {localDay(new Date(last.createdAt))} ↗</Link>
                          )}
                          {rows.map((q) => (
                            <Link key={q.id} to={note(q.id)}>
                              {q.title} · {q.project?.name ?? "个人练习"}
                              {d.events.find((e) => e.id === q.id)?.resolved ? " · 已解决" : ""}
                            </Link>
                          ))}
                          <Link to={note(s.id)}>能力笔记 →</Link>
                        </div>
                      </details>
                    );
                  })}
                </Panel>
              ))}
              <Panel title="待归类" bodyClassName="flow-list">
                {query.data.questions
                  .filter((q) => !q.links.some((l) => query.data.skills.some((s) => s.active && s.id === l.skill)))
                  .map((q) => (
                    <Link key={q.id} to={note(q.id)}>
                      {q.title} →
                    </Link>
                  ))}
                <Link to="/experiments">从任务记录学习问题 →</Link>
              </Panel>
              <LearningSkills />
            </>
          )}
        </>
      )}
    </Workspace>
  );
}
export function Bottlenecks() {
  const skills = useSkills();
  const [all, toggle] = useState(false);
  return (
    <Workspace
      title="瓶颈中心"
      actions={
        <Button asChild>
          <Link to="/experiments">制定实验 →</Link>
        </Button>
      }
    >
      {(d) => {
        const problems = d.events.filter((n) => ["question", "obstacle"].includes(n.kind) && (all || !n.resolved));
        const tasks = d.tasks.filter((t) => t.blocked && !t.doneAt);
        return (
          <>
            <label>
              <input type="checkbox" checked={all} onChange={(e) => toggle(e.target.checked)} /> 包含已解决问题
            </label>
            {skills.isError && <QueryError retry={skills.refetch} />}
            <Panel title="学习与目标卡点" count={problems.length} bodyClassName="flow-list">
              {!problems.length && <span>当前没有匹配的卡点。</span>}
              {problems.map((n) => {
                const attempts = skills.data?.questions.find((q) => q.id === n.id)?.attempts ?? [];
                const blocked = attempts.filter((a) => a.assessment === "blocked").length;
                return (
                  <div key={n.id}>
                    <Link to={note(n.id)}>
                      {n.title}
                      <small>
                        {n.day} ·{" "}
                        {n.resolved ? "已解决" : n.kind === "question" ? attempts.length + " 次尝试" : "待处理"}
                        {blocked >= 2 ? " · 多次受阻" : ""}
                      </small>
                    </Link>
                    {n.goal && <Link to={"/goals?focus=" + n.goal}>查看目标 →</Link>}
                  </div>
                );
              })}
            </Panel>
            <Panel title="等待前置任务" count={tasks.length} bodyClassName="flow-list">
              {tasks.length
                ? tasks.map((t) => (
                    <Link key={t.id} to={"/tasks?focusTask=" + t.id}>
                      {t.title} · {t.dueDay ?? "未排期"} ↗
                    </Link>
                  ))
                : "暂无受阻任务"}
            </Panel>
          </>
        );
      }}
    </Workspace>
  );
}

const forms = {
  决策: ["背景", "备选方案", "最终选择与依据", "预期结果"],
  验证: ["实际结果", "与预期的差异", "下次调整"],
  原则: ["适用情境", "行动原则"],
  资源: ["地址或文件路径", "用途"],
  事件: ["结果与证据"],
  回顾: ["方向与进展", "主要偏差", "下阶段调整"],
  精力: ["影响因素"],
  应用: ["执行结果"],
};
type Kind = keyof typeof forms;
type Draft = { title: string; values: string[]; date: string; project: string; score: string };
function RecordForm({
  kind,
  data,
  source,
  period,
}: {
  kind: Kind;
  data: WorkData;
  source?: Entry;
  period?: string;
}) {
  const cache = useWritingDraft<Draft>("growth");
  const key = [kind, source?.id, period, kind === "精力" ? data.today : ""].join(".");
  const blank: Draft = {
    title: source?.title ?? period ?? (kind === "精力" ? data.today : ""),
    values: [],
    date: "",
    project: String(source?.projects[0] ?? ""),
    score: "3",
  };
  const [draft, set] = useState(() => cache.read(key) ?? blank);
  function edit(changes: Partial<Draft>) {
    const next = { ...draft, ...changes };
    set(next);
    cache.write(key, next);
  }
  const record = useRecord(() => {
    cache.write(key);
    set(blank);
  });
  const fields = forms[kind];
  return (
    <details className="panel panel-body-pad" open={cache.read(key) ? true : undefined}>
      <summary>
        {source ? "补充" : "记录"}
        {kind}
      </summary>
      <form
        className="mt-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (record.isPending || !draft.title.trim() || fields.some((_, i) => !draft.values[i]?.trim())) return;
          const labels: string[] = [];
          if (source) labels.push("来源=" + source.id);
          if (draft.date) labels.push("验证日=" + draft.date);
          if (period) labels.push("周期=" + period);
          if (kind === "精力") labels.push("评分=" + draft.score);
          const body = fields.map((name, i) => "## " + name + "\n" + draft.values[i]!.trim()).join("\n\n");
          record.mutate({
            kind,
            body,
            title: draft.title.trim(),
            labels,
            projectId: Number(draft.project) || undefined,
          });
        }}
      >
        <fieldset disabled={record.isPending} className="grid min-w-0 gap-3">
          {kind !== "精力" && (
            <label>
              标题
              <TextInput
                required
                maxLength={200}
                value={draft.title}
                onChange={(e) => edit({ title: e.target.value })}
              />
            </label>
          )}
          {kind === "精力" ? (
            <label>
              今日精力
              <select value={draft.score} onChange={(e) => edit({ score: e.target.value })}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n} / 5
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <select
              aria-label="关联项目"
              value={draft.project}
              onChange={(e) => edit({ project: e.target.value })}
            >
              <option value="">个人记录</option>
              {data.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          {fields.map((name, i) => (
            <label key={name}>
              {name}
              <Textarea
                required
                rows={2}
                maxLength={5000}
                value={draft.values[i] ?? ""}
                onChange={(e) => {
                  const values = [...draft.values];
                  values[i] = e.target.value;
                  edit({ values });
                }}
              />
            </label>
          ))}
          {kind === "决策" && (
            <label>
              验证日期
              <input type="date" required value={draft.date} onChange={(e) => edit({ date: e.target.value })} />
            </label>
          )}
          <div className="desk-tools">
            <Button type="submit" ariaLabel={"保存" + kind} variant="primary" disabled={record.isPending}>
              保存{kind}
            </Button>
            {cache.status(key, () => set(blank))}
          </div>
        </fieldset>
      </form>
    </details>
  );
}
export const followups = (d: WorkData, id: number) => d.events.filter((n) => label(n, "来源") === String(id));
function Log({ data: d, kind, period }: { data: WorkData; kind: Kind; period?: string }) {
  const rows = d.events.filter((n) => n.kind === kind && (!period || label(n, "周期") === period));
  const [q, set] = useState("");
  return (
    <>
      <RecordForm key={period ?? kind} data={d} kind={kind} period={period} />
      <TextInput
        aria-label="检索记录"
        placeholder="搜索标题或正文"
        value={q}
        onChange={(e) => set(e.target.value)}
      />
      {rows
        .filter((n) => (n.title + n.body).toLowerCase().includes(q.toLowerCase()))
        .map((n) => {
          const children = followups(d, n.id);
          const due = label(n, "验证日");
          const url = n.body.split("\n")[1]?.trim();
          return (
            <Panel key={n.id} title={n.title} bodyClassName="flow-list">
              <small>
                {n.day}　
                {due &&
                  (children.some((c) => c.kind === "验证")
                    ? "已验证"
                    : (due <= d.today ? "待验证 · " : "验证日 · ") + due)}
              </small>
              <p>{n.body.replace(/^## /gm, "")}</p>
              <div className="desk-tools">
                <Link to={note(n.id)}>原文 ↗</Link>
                {label(n, "来源") && <Link to={note(Number(label(n, "来源")))}>回到来源 ↗</Link>}
                {kind === "资源" && url && /^(https?:\/\/|obsidian:\/\/open\?)/i.test(url) && (
                  <a href={url} target="_blank" rel="noreferrer">
                    打开资源 ↗
                  </a>
                )}
              </div>
              {children.map((c) => (
                <Link key={c.id} to={note(c.id)}>
                  {c.day} · {c.kind} · {c.title} ↗
                </Link>
              ))}
              {kind === "决策" && (
                <>
                  <RecordForm kind="验证" data={d} source={n} />
                  <RecordForm kind="原则" data={d} source={n} />
                </>
              )}
              {kind === "原则" && <RecordForm kind="应用" data={d} source={n} />}
            </Panel>
          );
        })}
    </>
  );
}
export function Decisions() {
  return (
    <Workspace title="决策日志">
      {(d) => (
        <>
          <DecisionArchive />
          <Log data={d} kind="决策" />
        </>
      )}
    </Workspace>
  );
}
export function Principles() {
  return <Workspace title="个人原则">{(d) => <Log data={d} kind="原则" />}</Workspace>;
}
export function Resources() {
  return (
    <Workspace
      title="资源库"
      actions={
        <Button asChild>
          <Link to="/integrations">Obsidian 设置</Link>
        </Button>
      }
    >
      {(d) => (
        <>
          <Log data={d} kind="资源" />
          <Panel title="项目入口" bodyClassName="flow-list">
            {d.projects.map((p) => (
              <div key={p.id}>
                <Link to={"/projects/" + p.id + "/wiki"}>{p.name} · 项目资料</Link>
                {p.entryUrl && /^https?:\/\//i.test(p.entryUrl) && (
                  <a href={p.entryUrl} target="_blank" rel="noreferrer">
                    外部链接 ↗
                  </a>
                )}
              </div>
            ))}
          </Panel>
        </>
      )}
    </Workspace>
  );
}
export function Calibration() {
  const [cadence, set] = useState("季度");
  return (
    <Workspace
      title="长期回顾"
      actions={
        <Button asChild>
          <Link to="/vision">人生蓝图</Link>
        </Button>
      }
    >
      {(d) => {
        const year = d.today.slice(0, 4);
        const period =
          cadence === "季度"
            ? year + "-Q" + Math.ceil(Number(d.today.slice(5, 7)) / 3)
            : cadence === "月度"
              ? d.today.slice(0, 7)
              : year;
        return (
          <>
            <div className="desk-tools">
              {["月度", "季度", "年度"].map((name) => (
                <Button key={name} aria-pressed={cadence === name} onClick={() => set(name)}>
                  {name}
                </Button>
              ))}
              <Link to="/annual">核对年度目标 →</Link>
              <Link to="/reports">查看周期数据 →</Link>
            </div>
            <Log key={period} data={d} kind="回顾" period={period} />
            <Panel title="历次调整" bodyClassName="flow-list">
              {d.events
                .filter((e) => e.kind === "回顾")
                .map((e) => (
                  <Link key={e.id} to={note(e.id)}>
                    {label(e, "周期")} · {e.title}
                  </Link>
                ))}
            </Panel>
          </>
        );
      }}
    </Workspace>
  );
}
export function Energy() {
  return (
    <Workspace title="精力记录">
      {(d) => {
        const days = [
          ...new Set([
            ...d.sessions.map((s) => s.day),
            ...d.sleep.map((s) => s.day),
            ...d.events.filter((n) => n.kind === "精力").map((n) => n.day),
          ]),
        ]
          .sort()
          .reverse();
        return (
          <>
            <RecordForm data={d} kind="精力" />
            <Panel title="精力、睡眠与专注" bodyClassName="flow-list">
              <small>同一天显示最近一次评分，历史评分保留在笔记中。</small>
              {days.map((day) => {
                const n = d.events.find((e) => e.day === day && e.kind === "精力");
                const sleep = d.sleep.find((s) => s.day === day)?.sleepMinutes;
                return (
                  <div key={day}>
                    <time>{day}</time>
                    {n ? <Link to={note(n.id)}>精力 {label(n, "评分")} / 5</Link> : <span>未评分</span>}
                    <span>睡眠 {sleep == null ? "—" : time(sleep * 60)}</span>
                    <span>专注 {time(seconds(d.sessions.filter((s) => s.day === day)))}</span>
                  </div>
                );
              })}
            </Panel>
          </>
        );
      }}
    </Workspace>
  );
}
export function Timeline() {
  const [year, setYear] = useState("");
  const [project, setProject] = useState(0);
  const [area, setArea] = useState(0);
  const [skill, setSkill] = useState(0);
  const skills = useSkills();
  return (
    <Workspace title="成长时间线">
      {(d) => {
        const titles: Record<string, string> = {
          work: "作品",
          confirm: "达成",
          feedback: "反馈",
          resolution: "突破",
          决策: "决策",
          验证: "验证",
          回顾: "回顾",
          事件: "重要事件",
          原则: "原则",
        };
        const rows = d.events
          .filter((n) => titles[n.kind])
          .map((n) => ({
            day: n.day,
            title: n.title,
            type: titles[n.kind],
            url: note(n.id),
            projects: n.projects,
            goal: n.goal,
            skills: [] as number[],
          }));
        for (const q of skills.data?.questions ?? [])
          for (const a of q.attempts) {
            if (a.assessment === "independent")
              rows.push({
                day: localDay(new Date(a.createdAt)),
                title: q.title,
                type: "独立完成",
                url: note(a.id),
                projects: q.project ? [q.project.id] : [],
                goal: undefined,
                skills: q.links.map((l) => l.skill),
              });
          }
        for (const g of d.goals)
          if (g.doneAt && !d.events.some((n) => n.goal === g.id && n.kind === "confirm"))
            rows.push({
              day: localDay(new Date(g.doneAt)),
              title: g.title,
              type: "达成",
              url: "/goals?focus=" + g.id,
              projects: [],
              goal: g.id,
              skills: [],
            });
        const selected = d.areas.find((a) => a.id === area);
        const visible = rows
          .filter((r) => {
            const associated = [...r.projects, ...d.links.filter((l) => l.goal === r.goal).map((l) => l.project)];
            return (
              r.day.startsWith(year) &&
              (!project || associated.includes(project)) &&
              (!selected ||
                selected.goals.includes(r.goal ?? 0) ||
                selected.projects.some((p) => associated.includes(p))) &&
              (!skill || r.skills.includes(skill))
            );
          })
          .sort((a, b) => b.day.localeCompare(a.day));
        return (
          <>
            <RecordForm kind="事件" data={d} />
            {skills.isError && <QueryError retry={skills.refetch} />}
            <div className="desk-tools">
              <select aria-label="年份" value={year} onChange={(e) => setYear(e.target.value)}>
                <option value="">全部年份</option>
                {[...new Set(rows.map((r) => r.day.slice(0, 4)))]
                  .sort()
                  .reverse()
                  .map((y) => (
                    <option key={y}>{y}</option>
                  ))}
              </select>
              <select aria-label="项目" value={project} onChange={(e) => setProject(Number(e.target.value))}>
                <option value={0}>所有项目</option>
                {d.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <select aria-label="领域" value={area} onChange={(e) => setArea(Number(e.target.value))}>
                <option value={0}>所有领域</option>
                {d.areas.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
              <select aria-label="能力" value={skill} onChange={(e) => setSkill(Number(e.target.value))}>
                <option value={0}>所有能力</option>
                {skills.data?.skills.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </div>
            <Panel title="成长记录" count={visible.length} bodyClassName="flow-list">
              {!visible.length && <span>当前范围没有记录。</span>}
              {visible.map((r) => (
                <div key={r.url}>
                  <time>{r.day}</time>
                  <b>{r.type}</b>
                  <Link to={r.url}>{r.title} ↗</Link>
                </div>
              ))}
            </Panel>
          </>
        );
      }}
    </Workspace>
  );
}

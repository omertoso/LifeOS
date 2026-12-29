import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "../lib/api";
import { readLocal, writeLocal } from "../lib/local";
import type { Goal, Milestone, Note, Project, WeeklyReport } from "../lib/types";
import { PageHead } from "../components/layout/PageHead";
import { Button, Loading, Panel } from "../components/ui";
import { TextInput, Textarea } from "../components/ui/fields";
import { QueryError } from "../components/ui/query-error";
import { AnnualCommitments } from "../components/planning/AnnualCommitments";
import { TaskLearning } from "../components/project/TaskLearning";
import { LearningActions } from "../components/project/LearningActions";
import { LearningSkills } from "../components/project/LearningSkills";
import { Learning, Strategy, quarter } from "../components/planning/Strategy";
import { DueTrials } from "../components/planning/DueTrials";
import { LearningReview } from "../components/LearningReview";
import { RenewalWebhook } from "../components/RenewalWebhook";
import { useNavSettings } from "../components/layout/NavSettings";
import { useWritingDraft, saveShortcut } from "../hooks/useWritingDraft";
import { useTheme } from "../hooks/useTheme";
import { exportNote } from "../lib/markdown";

const goalsQuery = { queryKey: ["goals"], queryFn: () => api.get<Goal[]>("/goals") };
const projectsQuery = { queryKey: ["projects"], queryFn: () => api.get<Project[]>("/projects") };
const yearNow = String(new Date().getFullYear());
const visionTemplate = "## 人生愿景\n\n\n## 三年方向\n\n\n## 今年最重要的结果\n\n";

export function Vision() {
  const qc = useQueryClient();
  const versions = useQuery({
    queryKey: ["notes", "vision"],
    queryFn: () => api.get<Note[]>("/notes?view=all&tag=人生蓝图&order=createdDesc"),
  });
  const draft = useWritingDraft<string>("vision");
  const [body, edit] = useState(() => draft.read("body"));
  const history = [...(versions.data ?? [])].sort((a, b) => b.id - a.id);
  const latest = history[0];
  const value = body ?? latest?.body ?? visionTemplate;
  const save = useMutation({
    mutationFn: (text: string) =>
      api.post<Note>("/notes", {
        title: "人生蓝图 · " + new Date().toLocaleDateString(),
        tags: "人生蓝图",
        inbox: false,
        body: text,
      }),
    onSuccess: (note) => {
      qc.setQueryData<Note[]>(["notes", "vision"], (old) => [note, ...(old ?? [])]);
      draft.write("body");
      edit(undefined);
      void qc.invalidateQueries({ queryKey: ["notes"] });
      void qc.invalidateQueries({ queryKey: ["note-tags"] });
      toast.success("已保存新版本");
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const ready =
    !save.isPending &&
    !!versions.data &&
    !!value.trim() &&
    value.trim() !== visionTemplate.trim() &&
    value.trim() !== latest?.body.trim();
  return (
    <>
      <PageHead
        title="人生蓝图"
        actions={
          <Button asChild>
            <Link to="/annual">年度规划 →</Link>
          </Button>
        }
      />
      <div className="life-split">
        <Panel title="愿景与方向" bodyClassName="life-stack">
          {versions.isError ? (
            <QueryError retry={versions.refetch} />
          ) : !versions.data ? (
            <Loading />
          ) : (
            <Textarea
              aria-label="愿景与方向"
              rows={14}
              value={value}
              disabled={save.isPending}
              onKeyDown={(event) => saveShortcut(event, () => ready && save.mutate(value))}
              onChange={(event) => {
                edit(event.target.value);
                draft.write("body", event.target.value);
              }}
            />
          )}
          <div className="desk-tools">
            <Button variant="primary" disabled={!ready} onClick={() => save.mutate(value)}>
              保存新版本
            </Button>
            {draft.status("body", () => edit(undefined))}
            {latest && <Button onClick={() => exportNote(latest)}>导出已保存的 Markdown</Button>}
          </div>
        </Panel>
        <Panel title="历史版本" bodyClassName="life-stack">
          {versions.data && !history.length && <p>首次保存后，可在这里回看每次调整。</p>}
          {history.map((n) => (
            <Link key={n.id} to={"/notes?note=" + n.id}>
              {new Date(n.createdAt).toLocaleString()} · #{n.id} ↗
            </Link>
          ))}
        </Panel>
      </div>
    </>
  );
}

export function Annual() {
  const goals = useQuery(goalsQuery);
  const projects = useQuery(projectsQuery);
  const [year, setYear] = useState(yearNow);
  const [q, setQ] = useState(0);
  const rows = goals.data?.filter(
    (g) => (!year || g.deadline?.startsWith(year)) && (!q || quarter(g) === q) && g.stage !== "archived",
  );
  return (
    <>
      <PageHead
        title="年度规划"
        actions={
          <Button asChild>
            <Link to="/goals">管理 OKR →</Link>
          </Button>
        }
      />
      <div className="life-stack">
        {goals.isError || projects.isError ? (
          <QueryError retry={() => Promise.all([goals.refetch(), projects.refetch()])} />
        ) : !rows || !projects.data ? (
          <Loading />
        ) : (
          <>
            <Strategy all={goals.data ?? []} year={year} setYear={setYear} q={q} setQ={setQ} />
            <AnnualCommitments goals={goals.data} projects={projects.data} year={year} q={q} />
            <Panel title="关键结果" bodyClassName="life-stack">
              {!rows.length && <Link to="/goals">为目标设置截止日期，纳入年度规划 →</Link>}
              {rows.map((g) => (
                <Link key={g.id} to={"/goals?focus=" + g.id}>
                  {g.deadline}　{g.title} · {g.progressValue}/{g.targetValue} {g.unit}
                </Link>
              ))}
            </Panel>
          </>
        )}
      </div>
    </>
  );
}

type QuestionIndex = { questions: { id: number; title: string; project?: { name: string } }[] };

export function LearningPlan() {
  const [query] = useSearchParams();
  const [question, choose] = useState(Number(query.get("question")) || 0);
  const index = useQuery({
    queryKey: ["task-learning", "skills"],
    queryFn: () => api.get<QuestionIndex>("/tasks/learning/skills"),
  });
  const reading = useQuery({
    queryKey: ["reading", "catalog"],
    queryFn: () => api.get<{ read: number; words: number; due: number }>("/reading/catalog"),
  });
  return (
    <>
      <PageHead
        title="学习计划"
        actions={
          <Button asChild>
            <Link to="/experiments">学习实验 →</Link>
          </Button>
        }
      />
      <div className="life-stack">
        <Panel title="项目练习" bodyClassName="life-stack">
          {index.isError ? (
            <QueryError retry={index.refetch} />
          ) : !index.data ? (
            <Loading />
          ) : !index.data.questions.length ? (
            <Link to="/experiments">从任务中记录第一个学习问题 →</Link>
          ) : (
            <select aria-label="安排学习问题" value={question} onChange={(e) => choose(Number(e.target.value))}>
              <option value={0}>选择问题，安排下一次练习</option>
              {index.data.questions.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.project?.name} · {q.title}
                </option>
              ))}
            </select>
          )}
          {question > 0 && <LearningActions key={question} question={question} />}
        </Panel>
        {reading.isError ? (
          <QueryError retry={reading.refetch} />
        ) : (
          reading.data && (
            <Learning expanded read={reading.data.read} words={reading.data.words} due={reading.data.due} />
          )
        )}
        <LearningSkills />
      </div>
    </>
  );
}

export function Experiments() {
  const [task, selectTask] = useState(0);
  const tasks = useQuery({
    queryKey: ["tasks", "learning-options"],
    queryFn: () => api.get<{ id: number; title: string; project?: { name: string } }[]>("/tasks?view=open"),
  });
  const report = useQuery({
    queryKey: ["reports", "weekly", undefined],
    queryFn: () => api.get<WeeklyReport>("/reports?kind=weekly"),
  });
  return (
    <>
      <PageHead
        title="学习实验"
        actions={
          <Button asChild>
            <Link to="/reports">本周复盘 →</Link>
          </Button>
        }
      />
      <div className="life-stack">
        <Panel title="记录瓶颈" bodyClassName="life-stack">
          {tasks.isError ? (
            <QueryError retry={tasks.refetch} />
          ) : !tasks.data ? (
            <Loading />
          ) : !tasks.data.length ? (
            <Link to="/projects">先创建一个项目任务 →</Link>
          ) : (
            <select aria-label="选择实验任务" value={task} onChange={(e) => selectTask(Number(e.target.value))}>
              <option value={0}>选择遇到困难的任务</option>
              {tasks.data.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.project?.name} · {t.title}
                </option>
              ))}
            </select>
          )}
          {task > 0 && <TaskLearning id={task} key={task} />}
          <Link to="/learning">安排练习与记录反馈 →</Link>
        </Panel>
        {report.isError ? (
          <QueryError retry={report.refetch} />
        ) : !report.data ? (
          <Loading />
        ) : (
          <>
            <DueTrials period={report.data.periodKey} current />
            <LearningReview period={report.data.periodKey} writable disabled={false} expanded />
          </>
        )}
      </div>
    </>
  );
}

export function Milestones() {
  const projects = useQuery(projectsQuery);
  const [params, setParams] = useSearchParams();
  const filter = params.get("project") ?? "";
  const select = (id: string) => setParams(id ? { project: id } : {}, { replace: true });
  const [showDone, toggle] = useState(false);
  const selected =
    projects.data?.filter((p) =>
      filter ? String(p.id) === filter : p.status !== "archived" && p.milestoneTotal > 0,
    ) ?? [];
  const queries = useQueries({
    queries: selected.map((p) => ({
      queryKey: ["milestones", p.id],
      queryFn: () => api.get<Milestone[]>("/projects/" + p.id + "/milestones"),
    })),
  });
  const rows = queries
    .flatMap((query, i) => (query.data ?? []).map((m) => ({ ...m, project: selected[i]! })))
    .filter((m) => showDone || !m.doneAt)
    .sort((a, b) => (a.dueDay ?? "9999").localeCompare(b.dueDay ?? "9999"));
  const failed = queries.find((query) => query.isError);
  return (
    <>
      <PageHead
        title="里程碑"
        actions={
          <Button asChild>
            <Link to={filter ? "/projects/" + filter + "?view=list" : "/projects"}>管理项目 →</Link>
          </Button>
        }
      />
      <div className="life-stack">
        <div className="desk-tools">
          <select aria-label="筛选项目" value={filter} onChange={(e) => select(e.target.value)}>
            <option value="">所有未归档项目</option>
            {projects.data?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <label>
            <input type="checkbox" checked={showDone} onChange={(e) => toggle(e.target.checked)} /> 含已完成
          </label>
        </div>
        {projects.isError ? (
          <QueryError retry={projects.refetch} />
        ) : failed ? (
          <QueryError retry={failed.refetch} />
        ) : projects.isLoading || queries.some((r) => r.isLoading) ? (
          <Loading />
        ) : (
          !rows.length && <p>当前范围没有里程碑。</p>
        )}
        {rows.map((m) => (
          <Link className="life-line panel" key={m.id} to={"/projects/" + m.projectId + "?view=list#ms-" + m.id}>
            <span>{m.dueDay ?? "未排期"}</span>
            <b>{m.title}</b>
            <span>
              {m.project.name} · {m.doneAt ? "已完成" : m.taskDone + "/" + m.taskTotal + " 项"}
            </span>
          </Link>
        ))}
      </div>
    </>
  );
}

const kinds: Record<string, string> = {
  work: "作品",
  feedback: "反馈",
  resolution: "突破",
  confirm: "达成确认",
  goal: "已达成",
};
type Proof = { id: number; kind: string; body: string; createdAt: string };
export function Results() {
  const goals = useQuery(goalsQuery);
  const [year, choose] = useState("");
  const [search, find] = useState("");
  const [kind, filter] = useState("");
  const projects = useQuery(projectsQuery);
  const links = useQuery({
    queryKey: ["entity-links", "contributions"],
    queryFn: () => api.get<{ goal: number; project: number }[]>("/planning/goals"),
  });
  const measured = goals.data?.filter((g) => g.requiresEvidence) ?? [];
  const evidence = useQueries({
    queries: measured.map((g) => ({
      queryKey: ["outcome", g.id],
      queryFn: () => api.get<Proof[]>("/goals/" + g.id + "/outcome"),
      staleTime: 0,
    })),
  });
  const entries = evidence.flatMap((query, i) =>
    (query.data ?? []).filter((n) => kinds[n.kind]).map((n) => ({ ...n, goal: measured[i]! })),
  );
  for (const goal of goals.data ?? []) {
    if (goal.doneAt && !entries.some((n) => n.goal.id === goal.id && n.kind === "confirm"))
      entries.push({
        id: goal.id,
        kind: "goal",
        createdAt: goal.doneAt,
        body: goal.progressValue + " / " + goal.targetValue + " " + (goal.unit ?? ""),
        goal,
      });
  }
  const dated = entries
    .map((n) => ({ ...n, day: new Date(n.createdAt).toLocaleDateString("sv-SE") }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const rows = dated.filter(
    (n) =>
      (!kind || kind === n.kind) &&
      n.day.startsWith(year) &&
      (n.goal.title + " " + n.body).toLowerCase().includes(search.trim().toLowerCase()),
  );
  const failed = evidence.find((q) => q.isError);
  return (
    <>
      <PageHead
        title="成果库"
        actions={
          <Button asChild>
            <Link to="/goals">记录交付证据 →</Link>
          </Button>
        }
      />
      <div className="life-stack">
        <div className="result-filter">
          <TextInput
            aria-label="搜索成果"
            placeholder="搜索结果或证据"
            value={search}
            onChange={(e) => find(e.target.value)}
          />
          <select aria-label="成果年份" value={year} onChange={(e) => choose(e.target.value)}>
            <option value="">全部年份</option>
            {[...new Set(dated.map((n) => n.day.slice(0, 4)))].map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
          <select aria-label="证据类型" value={kind} onChange={(e) => filter(e.target.value)}>
            <option value="">全部类型</option>
            {Object.entries(kinds).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        {projects.isError && <QueryError retry={projects.refetch} />}
        {links.isError && <QueryError retry={links.refetch} />}
        {goals.isError ? (
          <QueryError retry={goals.refetch} />
        ) : failed ? (
          <QueryError retry={failed.refetch} />
        ) : goals.isLoading || evidence.some((r) => r.isLoading) ? (
          <Loading />
        ) : (
          <p>
            {rows.length
              ? rows.length + " 条记录 · " + new Set(rows.map((n) => n.goal.id)).size + " 个关键结果"
              : dated.length
                ? "没有匹配的成果"
                : "在 OKR 记录作品、反馈或达成结果后，这里会按时间汇总。"}
          </p>
        )}
        {rows.map((n) => (
          <article key={n.kind + n.id} className="panel life-stack result-record">
            <div className="desk-tools">
              <time>{n.day}</time>
              <strong>{kinds[n.kind]}</strong>
              <Link to={"/goals?focus=" + n.goal.id}>{n.goal.title} ↗</Link>
            </div>
            <p className="whitespace-pre-wrap">{n.body}</p>
            {projects.data
              ?.filter((p) => links.data?.some((edge) => edge.goal === n.goal.id && edge.project === p.id))
              .map((p) => (
                <Link key={p.id} to={"/projects/" + p.id}>
                  关联项目 · {p.name} ↗
                </Link>
              ))}

            {n.kind !== "goal" && <Link to={"/notes?note=" + n.id}>查看原始证据 →</Link>}
          </article>
        ))}
      </div>
    </>
  );
}

export function Integrations() {
  const [vault, setVault] = useState(() => readLocal("obsidian.vault", ""));
  const calendar = new URL("/api/calendar-events/subscription.ics", window.location.origin).href;
  return (
    <>
      <PageHead title="集成与同步" />
      <div className="life-stack">
        <Panel title="Obsidian" bodyClassName="life-stack">
          <div className="desk-tools">
            <TextInput
              aria-label="默认仓库"
              placeholder="学习资料默认仓库名"
              value={vault}
              onChange={(e) => setVault(e.target.value)}
            />
            <Button
              onClick={() => {
                writeLocal("obsidian.vault", vault.trim());
                if (readLocal("obsidian.vault", "") === vault.trim()) toast.success("已保存默认仓库");
              }}
            >
              保存仓库
            </Button>
          </div>
          <Link to="/notes">从笔记导出 Markdown →</Link>
        </Panel>
        <Panel title="日历订阅 · 只读" bodyClassName="life-stack">
          <TextInput aria-label="订阅地址" value={calendar} readOnly onFocus={(e) => e.target.select()} />
          <Button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(calendar);
                toast.success("已复制");
              } catch {
                toast.error("请手动复制订阅地址");
              }
            }}
          >
            复制订阅地址
          </Button>
        </Panel>
        <Panel title="到期提醒" bodyClassName="life-stack">
          <RenewalWebhook />
        </Panel>
      </div>
    </>
  );
}

export function Preferences() {
  const { mode, toggle } = useTheme();
  const { control } = useNavSettings();
  return (
    <>
      <PageHead title="偏好设置" />
      <div className="life-stack">
        <Panel title="外观" bodyClassName="life-stack">
          <Button onClick={toggle}>切换到{mode === "dark" ? "浅色" : "深色"}主题</Button>
        </Panel>
        <Panel title="导航顺序与可见性" bodyClassName="life-stack">
          {control}
        </Panel>
        <Panel title="键盘快捷键" bodyClassName="life-stack">
          <span>T　今日　　G　日历　　C　快速收集</span>
          <span>Ctrl / ⌘ + K　搜索与命令　　Ctrl / ⌘ + ＼　折叠侧栏</span>
          <span>↑ ↓　移动焦点　　← →　折叠或展开分组　　Enter　打开</span>
        </Panel>
        <Panel title="数据与连接" bodyClassName="life-stack">
          <Link to="/integrations">集成与同步 →</Link>
          <Link to="/backup">数据备份 →</Link>
        </Panel>
      </div>
    </>
  );
}

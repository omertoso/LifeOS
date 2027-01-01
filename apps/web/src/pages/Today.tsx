import { TodayBrief } from "../components/Discovery";

const Outcome=lazy(()=>import("../components/planning/Outcome").then(m=>({default:m.Outcome})));
import {useDesk,readLocal} from "../components/workbench/context";
import { TextInput } from "@/components/ui/fields";
import { useFeedback } from "@/components/ui/overlays";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams, useNavigate } from "react-router-dom";
import { goalFraction, localDay, quantizeGoalValue } from "@lifeos/shared";
import { api } from "../lib/api";
import { timeLabel } from "../lib/calendar";
import { yuan } from "../lib/format";
import type { Goal, OverviewToday } from "../lib/types";
import {
  Bar,
  Check,
  Chip,
  EmptyState,
  Loading,
  Fields,
  Field,
  Notice,
  Panel,
  Priority,
  Row,
  SegBar,
  segFilled,
  Button,
  Sk,
  SkeletonPanel,
} from "../components/ui";
import { invalidateTaskQueries, offerReopen } from "../components/project/useTaskMutations";
import { BlockedBy } from "../components/project/BlockedBy";
import { Horizon } from "../components/layout/Horizon";
import { HABIT_ICON, TASK_ICON, NAV_MODULES } from "../components/layout/nav-config";
import { useStagger } from "../components/motion/Reveal";
import { QueryError } from "../components/ui/query-error";

const TodayWatch=lazy(()=>import("../components/planning/watch").then(m=>({default:m.TodayWatch})));
type TodaySection = "ledger" | "health" | "lifeos" | "goals";
const sectionKey = (name: TodaySection) => ["overview", name] as const;
function useTodaySection<T extends TodaySection>(name: T) {
  return useQuery({
    queryKey: sectionKey(name),
    queryFn: () => api.get<OverviewToday[T]>("/overview/" + name),
  });
}

/** 两个 YYYY-MM-DD 之间的天数差（to - from） */
function dayDiff(from: string, to: string): number {
  const a = new Date(`${from}T00:00:00`).getTime();
  const b = new Date(`${to}T00:00:00`).getTime();
  return Math.round((b - a) / 86400_000);
}

function greeting(h: number): string {
  if (h < 5) return "夜深了";
  if (h < 11) return "早上好";
  if (h < 14) return "中午好";
  if (h < 18) return "下午好";
  return "晚上好";
}

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

const moduleIcons = new Map(NAV_MODULES.flatMap(group => group.items.map(item => [item.key, item.icon] as const)));

/** 与任务月历一致，周一开头。按本地日历推算，跨月和夏令时都不按 24 小时累加。 */
function TodayHeader({ children }: { children: React.ReactNode }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(interval);
  }, []);
  const weekday = (now.getDay() + 6) % 7;
  return (
    <header className="page-head today-head">
      <div>
        <div className="page-eyebrow">
          <time dateTime={localDay()}>{now.getMonth() + 1} 月 {now.getDate()} 日 · 周{WEEKDAYS[weekday]}</time>
        </div>
        <h1 className="page-title">{greeting(now.getHours())}</h1>
        <div className="page-verdict">{children}</div>
      </div>
      <Horizon hour={now.getHours()} />
      <nav className="week-strip" aria-label="本周日历">
        {WEEKDAYS.map((label, index) => {
          const day = new Date(now);
          day.setDate(now.getDate() + index - weekday);
          return (
            <Link key={label} className="week-day" to={`/calendar?view=week&date=${localDay(day)}`} title={`查看 ${day.getMonth() + 1} 月 ${day.getDate()} 日安排`} aria-current={index === weekday ? "date" : undefined}>
              {label}
              <b>{String(day.getDate()).padStart(2, "0")}</b>
            </Link>
          );
        })}
      </nav>
    </header>
  );
}

function ReadingToday() {
  const { data } = useQuery({
    queryKey: ["reading", "today"],
    queryFn: () => api.get<{ count:number; article: { id:number; title: string; readAt: string | null } | null; due: number;
      plan: { enabled: boolean; hour: number; lastError: string | null } | null }>("/reading/today"),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  if (!data) return <div className="panel reading-today"><Sk w="52%" h={16} /></div>;
  const { article, due, plan } = data;
  return (
    <div className="panel reading-today">
      <Link to={article ? "/reading?article="+article.id : "/reading"}>
        {moduleIcons.get("/reading")}
        <b>RSS 订阅{data.count ? " · "+data.count : ""}</b>
        <span>{article ? (article.readAt ? "已读 · " : "") + article.title :
          plan?.enabled ? plan.lastError || `每日 ${plan.hour}:00 起投递` : plan ? "订阅已暂停" : "试读或订阅文章"}</span>
        <i aria-hidden="true" className="more-arrow">→</i>
      </Link>
      {due > 0 && <Link to="/reading?review=1">复习 {due} 词</Link>}
    </div>
  );
}

function TodayTaskCheck({ id, title }: { id: number; title: string }) {
  const check = useRef<HTMLButtonElement>(null);
  const qc = useQueryClient();
  const { message } = useFeedback();
  const complete = useMutation({
    onMutate: () => {
      const button = check.current;
      if (!button || document.activeElement !== button) return;
      const checks = [...document.querySelectorAll(".today-tasks .cb")];
      return checks.indexOf(button);
    },
    mutationFn: () => api.post<{undoVersion?:string}>("/tasks/bulk-update", {ids:[id],done:true}),
    onSuccess: async (result, __, index) => {
      offerReopen(qc,id,result.undoVersion);
      const row = check.current?.closest(".row");
      let exit: Animation | undefined;
      if (row?.animate && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        exit = row.animate(
          [{ opacity: 1, translate: "0 0" }, { opacity: .35, translate: "10px 0" }],
          { duration: 190, easing: "ease-in", fill: "forwards" },
        );
        await exit.finished.catch(() => {});
      }
      await invalidateTaskQueries(qc);
      exit?.cancel();
      if (index != null) requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return;
        const remaining = document.querySelectorAll<HTMLButtonElement>(".today-tasks .cb");
        (remaining[Math.min(index, remaining.length - 1)] ?? document.querySelector<HTMLElement>(".today-tasks button"))?.focus();
      });
    },
    onError: (e: Error) => void message.error(e.message),
  });
  return <Check taskId={id} ref={check} checked={complete.isPending} busy={complete.isPending} onChange={() => complete.mutate()} label={title} />;
}

const Agenda=lazy(()=>import("../components/planning/Agenda").then(m=>({default:m.Agenda})));
const PlanToday=lazy(()=>import("../components/calendar/ScheduleTaskModal").then(m=>({default:m.ScheduleTaskModal})));
const HabitManager = lazy(() => import("./Habits").then(m => ({default:m.HabitsPage})));
export function TodayPage() {
  const [agenda,openAgenda]=useState(false);
  const [plan,setPlan]=useState(false)
  const lastImport=readLocal<string>("qianji.import","")
  const {focus,session}=useDesk();
  const recent=readLocal<{id:number;name:string}[]>("recent",[]);
  const [params, setParams] = useSearchParams();
  const manage = params.has("habits");
  const { message } = useFeedback();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const { data: core, isLoading, error, refetch } = useQuery({
    queryKey: ["overview"],
    queryFn: () => api.get<Pick<OverviewToday, "tasks" | "habits">>("/overview/today?view=core"),
  });
  const goalsSummary = useTodaySection("goals");
  const ledgerSummary = useTodaySection("ledger");
  const healthSummary = useTodaySection("health");
  const lifeosSummary = useTodaySection("lifeos");
  const monitorSummary = useQuery({
    queryKey: ["monitors","today-summary"],
    queryFn: () => api.get<OverviewToday["monitors"]>("/overview/monitors"),
  });

  useEffect(() => {
    if (manage && !isLoading) document.getElementById("habit-manager")?.scrollIntoView({block:"center"});
  }, [manage,isLoading]);

  const toggleHabit = useMutation({
    mutationFn: (id: number) => api.post(`/habits/${id}/checks`),
    onSuccess: () => Promise.all([
      qc.invalidateQueries({ queryKey: ["overview"], exact: true }),
      qc.invalidateQueries({ queryKey: ["habits"] }),
    ]),
    onError: (e: Error) => void message.error(e.message),
  });

  /** 目标行内 ±N 推进的草稿（按目标 id 存） */
  const [showAllGoals, setShowAllGoals] = useState(false);
  const [goalDelta, setGoalDelta] = useState<Record<number, string>>({});

  // 目标推进：乐观更新。接口 2ms 就回，但先改本地缓存可以让进度条当场动起来。
  const bumpGoal = useMutation({
    mutationFn: ({ id, delta }: { id: number; delta: number }) => api.post<Goal>(`/goals/${id}/bump`, { delta }),
    onMutate: async ({ id, delta }) => {
      await qc.cancelQueries({ queryKey: sectionKey("goals") });
      const prev = qc.getQueryData<OverviewToday["goals"]>(sectionKey("goals"));
      qc.setQueryData<OverviewToday["goals"]>(sectionKey("goals"), old => old?.map(g => {
        if (g.id !== id) return g;
        const current = Math.max(0, quantizeGoalValue(g.current + delta, g.precision));
        return { ...g, current, percent: Math.round(goalFraction(current, g.target, g.baseline) * 100) };
      }));
      return { prev };
    },
    onError: (e: Error, _v, ctx) => {
      void message.error(e.message);
      if (ctx?.prev) qc.setQueryData(sectionKey("goals"), ctx.prev);
    },
    onSuccess: (g: Goal) => {
      if (g.stage === "done") void message.success(`目标达成：${g.title}`);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: sectionKey("goals") });
      void qc.invalidateQueries({ queryKey: ["goals"] });
    },
  });

  const taskList = useStagger<HTMLDivElement>();
  const habitList = useStagger<HTMLDivElement>();

  if (error && !core) return <div className="panel panel-body-pad" role="alert">今日读取失败 · {error.message} <Button onClick={() => void refetch()}>重试</Button></div>;
  if (isLoading || !core) {
    return (
      <div>
        <span className="sr-only" role="status">正在读取今日任务和习惯</span>
        <TodayHeader><Sk w="min(300px, 80vw)" h={20} /></TodayHeader>
        <div className="cols">
          <div className="col">
            <SkeletonPanel rows={8} />
            <SkeletonPanel rows={3} />
          </div>
          <div className="col">
            <SkeletonPanel rows={1} />
            <SkeletonPanel rows={2} />
            <SkeletonPanel rows={3} />
          </div>
        </div>
      </div>
    );
  }

  const data = {
    ...core,
    goals: goalsSummary.data ?? [],
    lifeos: lifeosSummary.data ?? { projects: [], renewalsExpiring: [], inboxNotes: 0 },
    ledger: ledgerSummary.data ?? { monthExpenseYuan: 0, monthIncomeYuan: 0, todayExpenseYuan: 0 },
    health: healthSummary.data ?? { today: null, weekExerciseGoal: 0, weekExerciseMinutes: 0, loggedDays: 0 },
  };
  const today = localDay();
  const estimates = readLocal<Record<number,number>>("planning.estimates",{});
  const priorities = readLocal<number[]>("priorities." + today, []);
  const taskBuckets = [
    { key: "today", title: "今日", tasks: data.tasks.topOpen.filter((t) => t.dueDay === today) },
    { key: "overdue", title: "逾期", tasks: data.tasks.topOpen.filter(t => t.dueDay && t.dueDay < today) },
    { key: "future", title: "未来", tasks: data.tasks.topOpen.filter((t) => Boolean(t.dueDay && t.dueDay > today)) },
    { key: "inbox", title: "未排期", tasks: data.tasks.topOpen.filter((t) => !t.dueDay) },
  ];
  const remaining = data.tasks.openCount;
  const uncheckedHabits = data.habits.items.filter(habit => !habit.checkedToday);
  const lastUncheckedHabit = uncheckedHabits.at(-1);
  const exerciseLeft = Math.max(0, data.health.weekExerciseGoal - data.health.weekExerciseMinutes);
  const exercisePct = data.health.weekExerciseGoal
    ? Math.min(100, Math.round((data.health.weekExerciseMinutes / data.health.weekExerciseGoal) * 100))
    : 0;

  // 需要你行动：待沉淀笔记
  const actions: { id: string; title: string; sub: string; right: string; onClick: () => void }[] = [];
  if (data.lifeos.inboxNotes > 0) {
    actions.push({
      id: "inbox",
      title: `${data.lifeos.inboxNotes} 篇笔记待沉淀`,
      sub: "笔记收件箱",
      right: "收件箱",
      onClick: () => navigate("/notes?view=inbox"),
    });
  }

  const urgentRenewal = data.lifeos.renewalsExpiring[0];
  const daysLeft = urgentRenewal ? dayDiff(today, urgentRenewal.dueDay) : 0;

  return (
    <div>
      <TodayHeader>
        <span aria-live="polite"><Link to="/tasks?view=today">今日待办 <strong key={data.tasks.dueToday}>{data.tasks.dueToday}</strong></Link></span>
        <span>已完成 <b key={data.tasks.doneToday}>{data.tasks.doneToday}</b></span>
        {data.health.weekExerciseGoal > 0 && (
          <span>{exerciseLeft > 0 ? <>本周运动还差 <b>{exerciseLeft}</b> 分钟</> : "本周运动已达标"}</span>
        )}
      </TodayHeader>
      <TodayBrief today={today}/>
      {Object.values(readLocal<Record<string,unknown>>("watch.v1",{})).some(v=>v===true) && <Suspense fallback={null}><TodayWatch/></Suspense>}

      {(session||recent.length>0)&&<div className="desk-recent">
       {session&&<button onClick={()=>focus(session.taskId)}>继续专注 · {session.title}</button>}
       {recent.length>0&&<small>最近项目</small>}
       {recent.slice(0,3).map(p=><Link key={p.id} to={"/projects/"+p.id+"?resume=1"}>{p.name}</Link>)}
      </div>}
      {agenda&&<Suspense fallback={null}><Agenda close={()=>openAgenda(false)}/></Suspense>}
      {plan&&<Suspense fallback={null}><PlanToday day={today} onClose={()=>setPlan(false)}/></Suspense>}
      <div className="cols today-board">
        <div className="col">
          <Panel
            icon={TASK_ICON}
            className="today-tasks"
            title="任务"
            count={remaining > data.tasks.topOpen.length ? `显示 ${data.tasks.topOpen.length} / ${remaining}` : `${remaining} 项`}
            extra={<div className="desk-tools"><Button size="sm" asChild><Link to="/actions">下一步</Link></Button><Button size="sm" onClick={()=>openAgenda(true)}>计划与收尾</Button><Button size="sm" onClick={()=>setPlan(true)}>安排今日</Button></div>}
            more="全部任务"
            onMore={() => navigate("/tasks")}
          >
            {data.tasks.topOpen.length === 0 ? (
              <EmptyState><Link to="/tasks">＋ 添加任务</Link></EmptyState>
            ) : (
              <div ref={taskList.ref} className={taskList.className}>
                {taskBuckets.map((bucket) => bucket.tasks.length > 0 && (
                  <section key={bucket.key} className="today-task-bucket" data-group={bucket.key}>
                    <div className="today-task-bucket__title">{bucket.title}<span>{bucket.key === "today" && data.tasks.dueToday > bucket.tasks.length
                      ? <Link to="/tasks?view=today">显示 {bucket.tasks.length} / {data.tasks.dueToday}</Link> : bucket.tasks.length}</span></div>
                    {bucket.tasks.map((t) => (
                      <Row
                        key={t.id}
                        done={Boolean(t.doneAt)}
                        title={<Link className="today-task-link" to={`/tasks?focusTask=${t.id}`}>{priorities.includes(t.id) && <span title="今日重点" className="text-primary">★ </span>}{t.title}</Link>}
                        sub={t.trialId || t.questionId || t.completedParents?.length || t.blockedBy?.length || (t.startMinute != null && t.dueDay) ? <span className="desk-tools">
                          <BlockedBy task={t} />
                          {t.completedParents?.map(parent => <Link key={parent.id} to={`/tasks?focusTask=${parent.id}`}>
                            交付例外 · {parent.title} ↗
                          </Link>)}
                          {t.trialId && <Link to={"/notes?note="+t.trialId}>查看原判断 ↗</Link>}
                          {t.questionId && <Link to={"/notes?note="+t.questionId}>回到学习问题 ↗</Link>}
                          {t.startMinute != null && t.dueDay && (
                          <Link className="task-calendar-link" to={`/calendar?view=week&date=${t.dueDay}`}>{timeLabel(t)} ↗</Link>
                          )}</span> : undefined}
                        right={
                          <span className="row-fields">
                            <button className="desk-start" title="开始专注 (F)" aria-label={"专注 "+t.title} onClick={()=>focus(t.id)}>▷</button><Priority level={t.priority} />
                            {t.tag && <Chip>{t.tag}</Chip>}
                            {t.dueDay && t.dueDay !== today && <span style={{ color: t.dueDay < today ? "var(--orange)" : "var(--text-3)" }}>
                              {t.dueDay.slice(5)}
                            </span>}
                          </span>
                        }
                      >
                        <TodayTaskCheck id={t.id} title={t.title} />
                      </Row>
                    ))}
                  </section>
                ))}
              </div>
            )}
          </Panel>

          <ReadingToday />

          <Panel
            icon={HABIT_ICON}
            title="习惯打卡"
            count={`${uncheckedHabits.length} 项待打卡`}
            more={manage ? "返回打卡" : "管理习惯"}
            onMore={() => setParams(manage ? {} : {habits:"1"}, {replace:true})}
          >
            {manage ? <div id="habit-manager" className="panel-body-pad" style={{maxHeight:"58vh",overflow:"auto"}}>
              <Suspense fallback="加载习惯…"><HabitManager /></Suspense>
            </div> : data.habits.items.length === 0 ? (
              <EmptyState><Link to="/?habits=1">＋ 添加习惯</Link></EmptyState>
            ) : (
              <>
              {lastUncheckedHabit && <div className="panel-body-pad">
                <Button size="sm" onClick={() => {
                  const target = document.getElementById("habit-tile-" + lastUncheckedHabit.id);
                  target?.focus({ preventScroll: true });
                  target?.scrollIntoView({ block: "nearest", inline: "nearest" });
                }}>定位末项</Button>
              </div>}
              <div className="tile-scroll">
                <div ref={habitList.ref} className={`card-grid-3 ${habitList.className}`}>
                  {data.habits.items.map((h) => (
                    <button
                      key={h.id}
                      id={"habit-tile-" + h.id}
                      type="button"
                      className={`tile ${h.checkedToday ? "is-ok" : ""}`}
                      aria-pressed={h.checkedToday}
                      aria-busy={toggleHabit.isPending && toggleHabit.variables === h.id}
                      onKeyDown={e => { if (e.repeat && e.key === "Enter") e.preventDefault(); }}
                      onClick={() => { if (!toggleHabit.isPending) toggleHabit.mutate(h.id); }}
                    >
                      <span className="tile-top">
                        <span className="tile-emoji">{h.emoji}</span>
                        <span className="tile-name">{h.name}</span>
                      </span>
                      <span className="tile-stat">
                        <b aria-hidden="true">{h.checkedToday ? "✓" : "＋"}</b>
                        <span>{h.checkedToday ? "已完成" : "打卡"}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
              </>
            )}
          </Panel>

          <Panel
            icon={moduleIcons.get("/goals")}
            title="关键结果"
            extra={data.goals.length > 4 && <Button size="sm" onClick={() => setShowAllGoals(!showAllGoals)}>{showAllGoals ? "收起" : "展开"}</Button>}
            count={goalsSummary.data && (!showAllGoals && data.goals.length > 4 ? `显示 4 / ${data.goals.length}` : `${data.goals.length} 个进行中`)}
            more="全部"
            onMore={() => navigate("/goals")}
          >
            {goalsSummary.isError ? <QueryError message="关键结果读取失败" retry={goalsSummary.refetch} /> :
              goalsSummary.isLoading ? <Loading /> : data.goals.length === 0 ? (
              <EmptyState><Link to="/goals">＋ 设置关键结果</Link></EmptyState>
            ) : (
              <div>
                {(showAllGoals ? data.goals : data.goals.slice(0, 4)).map((g) => {
                  if(g.requiresEvidence)return <Row key={g.id} title={<Link to={"/goals?focus="+g.id}>{g.title}</Link>} sub="待验证" right={<Suspense fallback={<Loading/>}><Outcome id={g.id} title={g.title} active/></Suspense>}/>;
                  const draft = goalDelta[g.id];
                  const delta = Number(draft);
                  const step = g.baseline == null ? 1 : -1;
                  const validDelta = Number.isFinite(delta) && delta !== 0 &&
                    Math.abs(quantizeGoalValue(delta, g.precision) - delta) <= 1e-8;
                  return (
                    <div key={g.id} style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)" }}>
                      <div className="today-goal">
                        <span className="row-title">
                          {g.title}
                          <em
                            key={g.current}
                            className="mono flash"
                            style={{ fontStyle: "normal", fontSize: "var(--fs-xs)", color: "var(--text-3)", marginLeft: 7 }}
                          >
                            {g.current}/{g.target}
                            {g.unit ?? ""}
                          </em>
                        </span>
                        {/* 行内推进：+1 一步，±N 自定义增量 */}
                        <span
                          className="row-actions"
                          style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button
                            size="sm"
                            ariaLabel={`${g.title} ${step > 0 ? "+1" : "-1"}`}
                            disabled={g.percent >= 100 || bumpGoal.isPending}
                            onClick={() => bumpGoal.mutate({ id: g.id, delta: step })}
                          >
                            {step > 0 ? "+1" : "−1"}
                          </Button>
                          <TextInput
                            className="input input--num"
                            type="number"
                            step="any"
                            placeholder="±N"
                            aria-label={`${g.title} 自定义增量`}
                            value={draft ?? ""}
                            onChange={(e) => setGoalDelta((d) => ({ ...d, [g.id]: e.target.value }))}
                            onKeyDown={(e) => {
                              if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat || bumpGoal.isPending || !validDelta) return;
                              bumpGoal.mutate({ id: g.id, delta });
                              setGoalDelta((d) => ({ ...d, [g.id]: "" }));
                            }}
                          />
                          <Button
                            size="sm"
                            disabled={bumpGoal.isPending || !validDelta}
                            onClick={() => {
                              bumpGoal.mutate({ id: g.id, delta });
                              setGoalDelta((d) => ({ ...d, [g.id]: "" }));
                            }}
                          >
                            推进
                          </Button>
                        </span>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 7 }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <SegBar filled={segFilled(g.percent)} />
                        </div>
                        <span className="mono" style={{ color: "var(--yellow-ink)", width: 38, textAlign: "right", flexShrink: 0 }}>
                          {g.percent}%
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
        </div>

        <div className="col">
          {lifeosSummary.isError && <QueryError message="项目与提醒读取失败" retry={lifeosSummary.refetch} />}
          {urgentRenewal && (
            <Link className="today-renewal" to="/renewals">
              <Notice
                title={urgentRenewal.name}
                sub={`${urgentRenewal.dueDay} 到期`}
                right={daysLeft < 0 ? `已逾期 ${-daysLeft} 天 ↗` : daysLeft === 0 ? "今天 ↗" : `${daysLeft} 天后 ↗`}
              />
            </Link>
          )}

          {data.lifeos.projects.length > 0 && <Panel
            icon={moduleIcons.get("/projects")}
            title="项目下一步"
            count={data.lifeos.projects.length}
            more="全部项目"
            onMore={() => navigate("/projects")}
          >
              <div>
                {data.lifeos.projects.slice(0, Math.max(4,data.lifeos.projects.filter(p=>p.nextTask!==undefined).length)).map((p) => p.nextTask!==undefined ? (
                  <Row key={p.id} title={<Link to={`/projects/${p.id}`}>{p.name}</Link>}
                    sub={p.nextTask ? <>
                      <span>{p.nextTask.title} · 预计 {estimates[p.nextTask.id]??(p.nextTask.endMinute!=null&&p.nextTask.startMinute!=null?p.nextTask.endMinute-p.nextTask.startMinute:30)} 分钟</span>
                      {p.goals?.map(g=><Link key={g.id} to={"/goals?focus="+g.id}> · {g.title}</Link>)}
                    </> : "任务已移出"}
                    right={!p.nextTask||p.nextTask.doneAt?<Link to={`/projects/${p.id}`}>选择下一步 →</Link>:p.nextTask.blocked?<span>等待前置</span>:
                      <Button size="sm" ariaLabel={"专注下一步 "+p.nextTask.title} onClick={()=>focus(p.nextTask!.id)}>开始专注</Button>}/>
                ) : (
                  <Row
                    key={p.id}
                    title={p.name}
                    right={<span className="more-arrow" aria-hidden="true">↗</span>}
                    sub={p.nextAction || undefined}
                    onClick={() => navigate(`/projects/${p.id}`)}
                  />
                ))}
              </div>
          </Panel>}

          <Panel icon={moduleIcons.get("/ledger")} title="本月收支" count={today.slice(0, 7)} more="明细" onMore={() => navigate("/ledger")}>
            {ledgerSummary.isError ? <QueryError message="收支读取失败" retry={ledgerSummary.refetch} /> :
              !ledgerSummary.data ? <Loading /> : <>
            <Fields>
              <Field label="收入" value={`¥${yuan(data.ledger.monthIncomeYuan)}`} />
              <Field label="支出" value={`¥${yuan(data.ledger.monthExpenseYuan)}`} />
              <Field
                label="结余"
                value={`¥${yuan(data.ledger.monthIncomeYuan - data.ledger.monthExpenseYuan)}`}
                tone={data.ledger.monthIncomeYuan >= data.ledger.monthExpenseYuan ? "green" : "orange"}
              />
            </Fields>
            <div className="ledger-summary">
              {lastImport&&<Link to="/ledger">{lastImport.slice(0,7)!==today.slice(0,7)?"本月待导入钱迹":"钱迹 · "+lastImport.slice(5)}</Link>}
              <span>今日支出 <b>¥{yuan(data.ledger.todayExpenseYuan)}</b></span>
              {data.ledger.monthIncomeYuan > 0 && <>
                <Bar value={data.ledger.monthExpenseYuan / data.ledger.monthIncomeYuan} tone="blue" />
                <span>支出占收入 {Math.round(100 * data.ledger.monthExpenseYuan / data.ledger.monthIncomeYuan)}%</span>
              </>}
            </div>
            </>}
          </Panel>

          {actions.length > 0 && (
            <Panel icon={moduleIcons.get("/notes")} title="待处理" count={actions.length}>
              <div>
                {actions.map((a, i) => (
                  <Row
                    key={a.id}
                    idx={String(i + 1).padStart(2, "0")}
                    title={a.title}
                    sub={a.sub}
                    right={<span style={{ color: "var(--orange)" }}>{a.right}</span>}
                    tone="orange"
                    onClick={a.onClick}
                  />
                ))}
              </div>
            </Panel>
          )}

          {(monitorSummary.isError || !!monitorSummary.data?.alerts.length) && <Panel
            icon={moduleIcons.get("/monitors")}
            title="监控信号"
            count={monitorSummary.data ? `${monitorSummary.data.activeCount} 项监控中` : undefined}
            more="监控"
            onMore={() => navigate("/monitors")}
          >
              {monitorSummary.isError && <QueryError message="监控信号读取失败" retry={monitorSummary.refetch} />}
              <div>
                {monitorSummary.data?.alerts.slice(0, 3).map((a) => (
                  <Row
                    key={a.id}
                    title={a.name}
                    sub={`${a.value} / 目标 ${a.targetValue} ${a.unit ?? ""}`}
                    right={<Chip tone="orange">买入</Chip>}
                    tone="orange"
                  />
                ))}
              </div>
          </Panel>}

          <Panel icon={moduleIcons.get("/health")} title="今日健康" more="健康" onMore={() => navigate("/health")}>
            {healthSummary.isError ? <QueryError message="健康记录读取失败" retry={healthSummary.refetch} /> :
              !healthSummary.data ? <Loading /> : <>
            <Fields>
              <Field label="体重" value={data.health.today?.weightKg != null ? `${data.health.today.weightKg}` : "—"} />
              <Field
                label="运动"
                value={data.health.today?.exerciseMinutes != null ? `${data.health.today.exerciseMinutes} 分` : "—"}
              />
              <Field
                label="睡眠"
                value={data.health.today?.sleepMinutes != null ? `${(data.health.today.sleepMinutes / 60).toFixed(1)} h` : "—"}
              />
            </Fields>
            <div style={{ padding: "12px 14px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: "var(--fs-xs)",
                  color: "var(--text-3)",
                  marginBottom: 6,
                }}
              >
                <span>本周运动</span>
                <span className="mono">
                  {data.health.weekExerciseMinutes} / {data.health.weekExerciseGoal} 分钟
                </span>
              </div>
              <Bar value={exercisePct / 100} thick />
              {data.health.loggedDays === 0 && (
                <div style={{ marginTop: 8, fontSize: "var(--fs-xs)", color: "var(--text-4)" }}>这周还没记录，去记一条吧</div>
              )}
            </div>
            </>}
          </Panel>
        </div>
      </div>
    </div>
  );
}

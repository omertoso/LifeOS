import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App } from "antd";
import { Link, useNavigate } from "react-router-dom";
import { localDay } from "@lifeos/shared";
import { api } from "../lib/api";
import { timeLabel } from "../lib/calendar";
import { yuan } from "../lib/format";
import type { Goal, OverviewToday } from "../lib/types";
import {
  Bar,
  Check,
  Chip,
  EmptyState,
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
import { invalidateTaskQueries } from "../components/project/useTaskMutations";
import { Horizon } from "../components/layout/Horizon";
import { NAV_MODULES } from "../components/layout/nav-config";
import { useStagger } from "../components/motion/Reveal";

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
          TODAY <time dateTime={localDay()}>{now.getMonth() + 1} 月 {now.getDate()} 日 · 周{WEEKDAYS[weekday]}</time>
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
    queryFn: () => api.get<{ article: { title: string; readAt: string | null } | null; due: number;
      plan: { enabled: boolean; hour: number; lastError: string | null } | null }>("/reading/today"),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  if (!data) return <div className="panel reading-today"><Sk w="52%" h={16} /></div>;
  const { article, due, plan } = data;
  return (
    <div className="panel reading-today">
      <Link to="/reading">
        {moduleIcons.get("/reading")}
        <b>每日英语</b>
        <span>{article ? (article.readAt ? "已读 · " : "") + article.title :
          plan?.enabled ? plan.lastError || `每天 ${plan.hour}:00 推送一篇` : plan ? "订阅已暂停" : "试读或订阅文章"}</span>
        <i aria-hidden="true" className="more-arrow">→</i>
      </Link>
      {due > 0 && <Link to="/reading?review=1">复习 {due} 词</Link>}
    </div>
  );
}

function TodayTaskCheck({ id, title }: { id: number; title: string }) {
  const check = useRef<HTMLButtonElement>(null);
  const qc = useQueryClient();
  const { message } = App.useApp();
  const complete = useMutation({
    mutationFn: () => api.post(`/tasks/${id}/toggle`),
    onSuccess: async () => {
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
    },
    onError: (e: Error) => void message.error(e.message),
  });
  return <Check ref={check} checked={complete.isPending} busy={complete.isPending} onChange={() => complete.mutate()} label={title} />;
}

export function TodayPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["overview"],
    queryFn: () => api.get<OverviewToday>("/overview/today"),
  });

  const toggleHabit = useMutation({
    mutationFn: (id: number) => api.post(`/habits/${id}/checks`),
    onSuccess: () => Promise.all([
      qc.invalidateQueries({ queryKey: ["overview"] }),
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
      await qc.cancelQueries({ queryKey: ["overview"] });
      const prev = qc.getQueryData<OverviewToday>(["overview"]);
      qc.setQueryData<OverviewToday>(["overview"], (old) => {
        if (!old) return old;
        return {
          ...old,
          goals: old.goals.map((g) => {
            if (g.id !== id) return g;
            const current = Math.max(0, Math.min(g.target, g.current + delta));
            return { ...g, current, percent: Math.min(100, Math.round((current / g.target) * 100)) };
          }),
        };
      });
      return { prev };
    },
    onError: (e: Error, _v, ctx) => {
      void message.error(e.message);
      if (ctx?.prev) qc.setQueryData(["overview"], ctx.prev);
    },
    onSuccess: (g: Goal) => {
      if (g.stage === "done") void message.success(`目标达成：${g.title}`);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["overview"] });
      void qc.invalidateQueries({ queryKey: ["goals"] });
    },
  });

  const taskList = useStagger<HTMLDivElement>();
  const habitList = useStagger<HTMLDivElement>();

  if (error && !data) return <div className="panel panel-body-pad" role="alert">今日读取失败 · {error.message} <Button onClick={() => void refetch()}>重试</Button></div>;
  if (isLoading || !data) {
    return (
      <div>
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

  const today = localDay();
  const taskBuckets = [
    { key: "today", title: "今日", tasks: data.tasks.topOpen.filter((t) => t.dueDay === today) },
    { key: "future", title: "未来", tasks: data.tasks.topOpen.filter((t) => Boolean(t.dueDay && t.dueDay > today)) },
    { key: "inbox", title: "待办", tasks: data.tasks.topOpen.filter((t) => !t.dueDay || t.dueDay < today) },
  ];
  const remaining = data.tasks.openCount;
  const habitDone = data.habits.items.filter((h) => h.checkedToday).length;
  const exerciseLeft = Math.max(0, data.health.weekExerciseGoal - data.health.weekExerciseMinutes);
  const exercisePct = data.health.weekExerciseGoal
    ? Math.min(100, Math.round((data.health.weekExerciseMinutes / data.health.weekExerciseGoal) * 100))
    : 0;

  // 需要你行动：生日 + 逾期联系 + 待沉淀笔记
  const actions: { id: string; title: string; sub: string; right: string; onClick: () => void }[] = [];
  for (const b of data.contacts.birthdays.slice(0, 3)) {
    actions.push({
      id: `b-${b.id}`,
      title: `${b.name} · 生日`,
      sub: "联系人",
      right: b.daysLeft === 0 ? "今天" : `T-${b.daysLeft}d`,
      onClick: () => navigate("/contacts"),
    });
  }
  for (const o of data.contacts.overdue.slice(0, 3)) {
    actions.push({
      id: `o-${o.id}`,
      title: `${o.name} · 该联系了`,
      sub: o.daysSinceContact == null ? "从未联系" : `${o.daysSinceContact} 天没联系`,
      right: "逾期",
      onClick: () => navigate("/contacts"),
    });
  }
  if (data.lifeos.inboxNotes > 0) {
    actions.push({
      id: "inbox",
      title: `${data.lifeos.inboxNotes} 篇笔记待沉淀`,
      sub: "知识库收件箱",
      right: "收件箱",
      onClick: () => navigate("/notes"),
    });
  }

  const urgentRenewal = data.lifeos.renewalsExpiring[0];
  const daysLeft = urgentRenewal ? dayDiff(today, urgentRenewal.dueDay) : 0;

  return (
    <div>
      <TodayHeader>
        <span aria-live="polite">待办 <strong key={remaining}>{remaining}</strong></span>
        <span>今日完成 <b key={data.tasks.doneToday}>{data.tasks.doneToday}</b></span>
        {data.health.weekExerciseGoal > 0 && (
          <span>{exerciseLeft > 0 ? <>本周运动还差 <b>{exerciseLeft}</b> 分钟</> : "本周运动已达标"}</span>
        )}
      </TodayHeader>

      <div className="cols today-board">
        <div className="col">
          <Panel
            icon={moduleIcons.get("/tasks")}
            className="today-tasks"
            title="今日待办"
            count={remaining > data.tasks.topOpen.length ? `显示 ${data.tasks.topOpen.length} / ${remaining}` : `${remaining} 项`}
            more="全部"
            onMore={() => navigate("/tasks")}
          >
            {data.tasks.topOpen.length === 0 ? (
              <EmptyState code="INBOX ZERO">收集箱空了，去添加一个吧</EmptyState>
            ) : (
              <div ref={taskList.ref} className={taskList.className}>
                {taskBuckets.map((bucket) => bucket.tasks.length > 0 && (
                  <section key={bucket.key} className="today-task-bucket" data-group={bucket.key}>
                    <div className="today-task-bucket__title">{bucket.title}<span>{bucket.tasks.length}</span></div>
                    {bucket.tasks.map((t) => (
                      <Row
                        key={t.id}
                        done={Boolean(t.doneAt)}
                        title={<Link className="today-task-link" to={`/tasks?focusTask=${t.id}`}>{t.title}</Link>}
                        sub={t.startMinute != null && t.dueDay ? (
                          <Link className="task-calendar-link" to={`/calendar?view=week&date=${t.dueDay}`}>{timeLabel(t)} ↗</Link>
                        ) : undefined}
                        right={
                          <span className="row-fields">
                            <Priority level={t.priority} />
                            {t.tag && <Chip>{t.tag}</Chip>}
                            {t.dueDay && <span style={{ color: t.dueDay < today ? "var(--orange)" : "var(--text-3)" }}>
                              {t.dueDay < today ? "逾期 " : ""}{t.dueDay.slice(5)}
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
            icon={moduleIcons.get("/habits")}
            title="习惯打卡"
            count={`${habitDone} / ${data.habits.total}`}
            more="管理"
            onMore={() => navigate("/habits")}
          >
            {data.habits.items.length === 0 ? (
              <EmptyState code="NO HABITS">还没有习惯，去建立第一个吧</EmptyState>
            ) : (
              // 容器封顶两行再多露一截：习惯再多也只在内部滚动，不把整页越撑越长
              <div className="tile-scroll">
                <div ref={habitList.ref} className={`card-grid-3 ${habitList.className}`}>
                  {data.habits.items.map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      className={`tile ${h.checkedToday ? "is-ok" : ""}`}
                      aria-pressed={h.checkedToday}
                      disabled={toggleHabit.isPending && toggleHabit.variables === h.id}
                      onClick={() => toggleHabit.mutate(h.id)}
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
            )}
          </Panel>

          <Panel
            icon={moduleIcons.get("/goals")}
            title="目标进度"
            extra={data.goals.length > 4 && <Button size="sm" onClick={() => setShowAllGoals(!showAllGoals)}>{showAllGoals ? "收起" : "展开"}</Button>}
            count={!showAllGoals && data.goals.length > 4 ? `显示 4 / ${data.goals.length}` : `${data.goals.length} 个进行中`}
            more="全部"
            onMore={() => navigate("/goals")}
          >
            {data.goals.length === 0 ? (
              <EmptyState code="NO GOALS">还没有进行中的目标</EmptyState>
            ) : (
              <div>
                {(showAllGoals ? data.goals : data.goals.slice(0, 4)).map((g) => {
                  const draft = goalDelta[g.id];
                  const delta = Number(draft);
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
                            ariaLabel={`${g.title} +1`}
                            disabled={g.current >= g.target || bumpGoal.isPending}
                            onClick={() => bumpGoal.mutate({ id: g.id, delta: 1 })}
                          >
                            +1
                          </Button>
                          <input
                            className="input input--num"
                            type="number"
                            placeholder="±N"
                            aria-label={`${g.title} 自定义增量`}
                            value={draft ?? ""}
                            onChange={(e) => setGoalDelta((d) => ({ ...d, [g.id]: e.target.value }))}
                            onKeyDown={(e) => {
                              if (e.key !== "Enter" || bumpGoal.isPending || !Number.isInteger(delta) || delta === 0) return;
                              bumpGoal.mutate({ id: g.id, delta });
                              setGoalDelta((d) => ({ ...d, [g.id]: "" }));
                            }}
                          />
                          <Button
                            size="sm"
                            disabled={bumpGoal.isPending || !Number.isInteger(delta) || delta === 0}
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
          {urgentRenewal && (
            <Link className="today-renewal" to="/renewals">
              <Notice
                title={urgentRenewal.name}
                sub={`${urgentRenewal.dueDay} 到期`}
                right={daysLeft < 0 ? `已逾期 ${-daysLeft} 天 ↗` : daysLeft === 0 ? "今天 ↗" : `${daysLeft} 天后 ↗`}
              />
            </Link>
          )}

          <Panel icon={moduleIcons.get("/ledger")} title="本月收支" count={today.slice(0, 7)} more="明细" onMore={() => navigate("/ledger")}>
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
              <span>今日支出 <b>¥{yuan(data.ledger.todayExpenseYuan)}</b></span>
              {data.ledger.monthIncomeYuan > 0 && <>
                <Bar value={data.ledger.monthExpenseYuan / data.ledger.monthIncomeYuan} tone="blue" />
                <span>支出占收入 {Math.round(100 * data.ledger.monthExpenseYuan / data.ledger.monthIncomeYuan)}%</span>
              </>}
            </div>
          </Panel>

          {actions.length > 0 && (
            <Panel icon={moduleIcons.get("/contacts")} title="需要你行动" count={actions.length}>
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

          <Panel
            icon={moduleIcons.get("/monitors")}
            title="监控信号"
            count={`${data.monitors.activeCount} 项监控中`}
            more="监控"
            onMore={() => navigate("/monitors")}
          >
            {data.monitors.alerts.length === 0 ? (
              <EmptyState code="NO SIGNAL">
                {data.monitors.activeCount > 0
                  ? `${data.monitors.activeCount} 个监控在盯，暂时不需要出手`
                  : "还没有监控项，比如盯一下硬盘价格"}
              </EmptyState>
            ) : (
              <div>
                {data.monitors.alerts.slice(0, 3).map((a) => (
                  <Row
                    key={a.id}
                    title={a.name}
                    sub={`${a.value} / 目标 ${a.targetValue} ${a.unit ?? ""}`}
                    right={<Chip tone="orange">买入</Chip>}
                    tone="orange"
                  />
                ))}
              </div>
            )}
          </Panel>

          <Panel
            icon={moduleIcons.get("/projects")}
            title="项目下一步"
            count={`${data.lifeos.projects.length} 个项目`}
            more="项目"
            onMore={() => navigate("/projects")}
          >
            {data.lifeos.projects.length === 0 ? (
              <EmptyState code="NO PROJECTS">还没有进行中的项目</EmptyState>
            ) : (
              <div>
                {data.lifeos.projects.slice(0, 4).map((p) => (
                  <Row
                    key={p.id}
                    title={p.name}
                    right={<span className="more-arrow" aria-hidden="true">↗</span>}
                    sub={p.nextAction ?? "还没写下下一步"}
                    onClick={() => navigate(`/projects/${p.id}`)}
                  />
                ))}
              </div>
            )}
          </Panel>

          <Panel icon={moduleIcons.get("/health")} title="今日健康" more="健康" onMore={() => navigate("/health")}>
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
          </Panel>
        </div>
      </div>
    </div>
  );
}

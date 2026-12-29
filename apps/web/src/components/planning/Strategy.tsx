import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import dayjs from "dayjs";
import { goalFraction } from "@lifeos/shared";
import { toast } from "sonner";
import { api } from "../../lib/api";
import type { Goal, Project } from "../../lib/types";
import { Button, Bar } from "../ui";
import { QueryError } from "../ui/query-error";
import { WorkspaceDialog } from "../ui/overlays";
import { configure, rules, sync } from "./rules";
export const quarter = (g: Goal) => (g.deadline ? Math.ceil(Number(g.deadline.slice(5, 7)) / 3) : 0);
export function Strategy({
  all,
  year,
  setYear,
  q,
  setQ,
}: {
  all: Goal[];
  year: string;
  setYear: (s: string) => void;
  q: number;
  setQ: (n: number) => void;
}) {
  const years = [
    ...new Set([
      String(new Date().getFullYear()),
      String(new Date().getFullYear() + 1),
      ...all.flatMap((g) => (g.deadline ? [g.deadline.slice(0, 4)] : [])),
    ]),
  ].sort();
  const group = all.filter(
    (g) => (!year || g.deadline?.startsWith(year)) && (!q || quarter(g) === q) && g.stage !== "archived",
  );
  const rate = group.length
    ? Math.round(
        (group.reduce((s, g) => s + goalFraction(g.progressValue, g.targetValue, g.baseline), 0) * 100) / group.length,
      )
    : 0;
  return (
    <div className="plan-strip">
      <select aria-label="目标年度" value={year} onChange={(e) => setYear(e.target.value)}>
        <option value="">全部年度</option>
        {years.map((y) => (
          <option key={y}>{y}</option>
        ))}
      </select>
      <div className="desk-tools">
        {[0, 1, 2, 3, 4].map((n) => (
          <Button size="sm" key={n} aria-pressed={n === q} onClick={() => setQ(n)}>
            {n ? "Q" + n : "全年"}
          </Button>
        ))}
      </div>
      <span className="card-meta">
        按截止日 · {group.filter((g) => g.stage === "done").length}/{group.length} 达成 · 平均 {rate}%
      </span>
      <Bar value={rate / 100} />
    </div>
  );
}
export function Signal({ goal: g, projects }: { goal: Goal; projects: Project[] }) {
  const [open, show] = useState(false);
  const current = rules()[g.id];
  const days = dayjs().diff(dayjs(g.progressHistory?.[0]?.createdAt ?? g.createdAt), "day");
  const left = g.deadline ? dayjs(g.deadline).startOf("day").diff(dayjs().startOf("day"), "day") : Infinity;
  const risk = left < 0 ? "已逾期" : left <= 7 ? "临近截止" : days >= 14 ? days + " 天未推进" : "";
  return (
    <div className="plan-meta">
      {g.stage === "active" && risk && <strong>{risk}</strong>}
      {g.deadline && (
        <span>
          {g.deadline.slice(0, 4)} Q{quarter(g)}
        </span>
      )}
      {projects.map((p) => (
        <Link key={p.id} to={"/projects/" + p.id}>
          {p.name} · {p.taskDone}/{p.taskTotal} 项
        </Link>
      ))}
      {!g.requiresEvidence && g.baseline == null && g.stage !== "archived" && (
        <button onClick={() => show(true)}>
          {current ? (current.source === "tasks" ? "项目自动推进" : "阅读自动推进") : "设置自动推进"}
        </button>
      )}
      {!g.requiresEvidence && g.baseline == null && current?.createdAt === g.createdAt && current.source === "tasks" && (
        <CountedTasks goal={g} since={current.since} />
      )}
      {open && <RuleDialog goal={g} close={() => show(false)} />}
    </div>
  );
}
function CountedTasks({ goal, since }: { goal: Goal; since: string }) {
  const [open, show] = useState(false);
  const tasks = useQuery({
    queryKey: ["goals", goal.id, "counted", since, goal.deadline, goal.progressValue],
    queryFn: () => api.get<{id:number; title:string; doneAt:string; project:{name:string}}[]>(
      "/planning/goals/" + goal.id + "/tasks?since=" + encodeURIComponent(since),
    ),
    enabled: open,
    staleTime: 0,
  });
  return (
    <details onToggle={e => show(e.currentTarget.open)} className="min-w-0">
      <summary className="cursor-pointer">计入明细</summary>
      {open && (tasks.isError ? <QueryError retry={tasks.refetch} /> : !tasks.data ? "读取中…" : (
        <div className="grid gap-2 py-2 max-h-56 overflow-auto break-all">
          <small>{since} 起 · 已完成的末级任务 {tasks.data.length} 项</small>
          {tasks.data.length !== goal.progressValue && <strong>当前明细与已保存进度不同，请核对自动推进设置。</strong>}
          {tasks.data.map(t => (
            <Link key={t.id} to={"/tasks?focusTask=" + t.id}>
              {dayjs(t.doneAt).format("YYYY-MM-DD")} · {t.project.name} · {t.title}
            </Link>
          ))}
        </div>
      ))}
    </details>
  );
}

function RuleDialog({ goal: g, close, reading = false }: { reading?: boolean; goal: Goal; close: () => void }) {
  const qc = useQueryClient(),
    current = rules()[g.id];
  const [source, set] = useState(
    reading && current?.source !== "reading"
      ? "reading:"
      : current?.source === "reading"
        ? "reading:" + (current.planId ?? "")
        : "tasks",
  );
  const [since, start] = useState(current?.since ?? dayjs(g.createdAt).format("YYYY-MM-DD"));
  const library = useQuery({
    queryKey: ["reading","catalog"],
    queryFn: () => api.get<{ plans: { id: number; label: string }[] }>("/reading/catalog"),
  });
  const save = useMutation({
    mutationFn: () =>
      sync(qc, {
        id: g.id,
        createdAt: g.createdAt,
        expected: g.progressValue,
        source: source === "tasks" ? "tasks" : "reading",
        planId: Number(source.split(":")[1]) || undefined,
        since,
      }),
    onSuccess: (r) => {
      configure(g.id, r);
      close();
      toast.success("已同步进度 " + r.expected);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <WorkspaceDialog
      open
      title="自动推进"
      onCancel={close}
      onOk={() => save.mutate()}
      confirmLoading={save.isPending}
      okText="按实际数量替换进度"
      okButtonProps={{ disabled: !since || (!!g.deadline && since > g.deadline) }}
    >
      <div className="desk-stack plan-form">
        <b>
          {g.title} · 当前 {g.progressValue}/{g.targetValue}
        </b>
        <select aria-label="进度来源" value={source} onChange={(e) => set(e.target.value)}>
          <option value="tasks">关联项目 · 已完成末级任务</option>
          <option value="reading:">RSS · 全部订阅已读文章</option>
          {library.data?.plans.map((p) => (
            <option key={p.id} value={"reading:" + p.id}>
              {p.label} · 已读文章
            </option>
          ))}
        </select>
        <label>
          起算日{" "}
          <input type="date" value={since} max={g.deadline ?? undefined} onChange={(e) => start(e.target.value)} />
        </label>
        <small>统计至{g.deadline ?? "今日"}。本浏览器内完成、撤销或标记已读后重新计数。手动改变进度后暂停。</small>
        {current && (
          <Button
            onClick={() => {
              configure(g.id);
              close();
            }}
          >
            停止自动推进并保留进度
          </Button>
        )}
      </div>
    </WorkspaceDialog>
  );
}
export function Learning({ read, words, due, expanded }: { expanded?: boolean; read: number; words: number; due: number }) {
  const goals = useQuery({ queryKey: ["goals"], queryFn: () => api.get<Goal[]>("/goals") });
  const [id, set] = useState(0);
  const target = goals.data?.find((g) => g.id === id);
  const active = goals.data?.filter((g) => g.baseline == null && rules()[g.id]?.source === "reading") ?? [];
  return (
    <details className="plan-fold" open={expanded}>
      <summary>
        学习计划 · 已读 {read} 篇 · 生词 {words} · 待复习 {due}
      </summary>
      <div className="desk-stack">
        {active.map((g) => (
          <Link key={g.id} to={"/goals?focus=" + g.id}>
            {g.title} · {g.progressValue}/{g.targetValue} {g.unit}
            <Bar value={goalFraction(g.progressValue, g.targetValue, g.baseline)} />
          </Link>
        ))}
        <div className="desk-tools plan-form">
          <select aria-label="选择学习目标" value={id} onChange={(e) => set(Number(e.target.value))}>
            <option value={0}>关联已有 KR</option>
            {goals.data
              ?.filter((g) => !g.requiresEvidence && g.baseline == null && g.stage !== "archived")
              .map((g) => (
                <option value={g.id} key={g.id}>
                  {g.title}
                </option>
              ))}
          </select>
          <Link to="/goals">管理目标 →</Link>
        </div>
        {target && <RuleDialog reading key={id} goal={target} close={() => set(0)} />}
      </div>
    </details>
  );
}

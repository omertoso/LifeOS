import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { Button } from "../ui";
import { ConfirmAction } from "../ui/overlays";
import { QueryError } from "../ui/query-error";
import { TextInput } from "../ui/fields";

type Skill = { id: number; title: string; active: boolean };
const results = { independent: "独立完成", assisted: "借助帮助完成", blocked: "仍未完成" };
type Question = {
  id: number;
  title: string;
  project: { id: number; name: string } | null;
  links: { skill: number; link: number }[];
  attempts: { id: number; createdAt: string; assessment?: keyof typeof results; projectId?: number | null }[];
};
type Index = { skills: Skill[]; questions: Question[] };
const queryKey = ["task-learning", "skills"];
const label = (s: Skill) => s.title + " #" + s.id + (s.active ? "" : " · 已移除标签");
function Classify({ skills, row }: { skills: Skill[]; row: Question }) {
  const qc = useQueryClient();
  const [chosen, setChosen] = useState<Skill>();
  const change = useMutation({
    mutationFn: ({ skill, removeLink }: { skill: Skill; removeLink?: number }) =>
      api.post("/tasks/learning/" + row.id + "/skills", { skill: skill.id, title: skill.title, removeLink }),
    onSuccess: () => setChosen(undefined),
    onError: (e: Error) => toast.error(e.message),
    onSettled: () => qc.invalidateQueries({ queryKey }),
  });
  const options = skills.filter((s) => s.active && !row.links.some((l) => l.skill === s.id));
  const valid = chosen && options.find((s) => s.id === chosen.id && s.title === chosen.title);
  return (
    <fieldset disabled={change.isPending} className="desk-stack min-w-0">
      {row.links.map((l) => {
        const s = skills.find((item) => item.id === l.skill);
        return (
          s && (
            <div className="desk-tools" key={l.link}>
              <Link to={"/notes?note=" + s.id}>{label(s)} ↗</Link>
              <ConfirmAction
                title="只移除这条归类？问题和尝试都会保留。"
                okText="移除"
                cancelText="取消"
                onConfirm={() => change.mutate({ skill: s, removeLink: l.link })}
              >
                <Button size="sm">移除归类</Button>
              </ConfirmAction>
            </div>
          )
        );
      })}
      {options.length > 0 ? (
        <div className="flex min-w-0 gap-1">
          <select
            aria-label={"问题 #" + row.id + " 的能力方向"}
            className="min-w-0 flex-1"
            value={valid?.id ?? ""}
            onChange={(e) => setChosen(options.find((s) => s.id === Number(e.target.value)))}
          >
            <option value="">选择能力方向</option>
            {options.map((s) => (
              <option key={s.id} value={s.id}>
                {label(s)}
              </option>
            ))}
          </select>
          <Button size="sm" disabled={!valid} onClick={() => valid && change.mutate({ skill: valid })}>
            归类
          </Button>
        </div>
      ) : (
        !row.links.length && <small>在笔记中给普通笔记添加「能力方向」标签后即可归类。</small>
      )}
    </fieldset>
  );
}

export function LearningSkills({ question, onNew }: { question?: number; onNew?: () => void }) {
  const [open, setOpen] = useState(false);
  const [selected, select] = useState("all");
  const [filter, search] = useState("");
  const query = useQuery({
    queryKey,
    queryFn: () => api.get<Index>("/tasks/learning/skills"),
    enabled: open,
    staleTime: 0,
  });
  const skills = query.data?.skills ?? [];
  const rows = query.data?.questions ?? [];
  const single = rows.find((q) => q.id === question);
  const value = skills.some((s) => String(s.id) === selected) || selected === "none" ? selected : "all";
  const visible = rows.filter(
    (q) =>
      (value === "all" || (value === "none" ? !q.links.length : q.links.some((l) => l.skill === Number(value)))) &&
      [q.title, q.project?.name, q.id].join(" ").toLowerCase().includes(filter.trim().toLowerCase()),
  );
  return (
    <details className="plan-fold my-2" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{question ? "归入能力方向" : "能力回顾 · 跨项目尝试"}</summary>
      {open &&
        (query.isError ? (
          <QueryError retry={query.refetch} />
        ) : !query.data ? (
          <small>读取学习问题…</small>
        ) : question ? (
          single ? (
            <Classify skills={skills} row={single} />
          ) : (
            <small>问题已不可用</small>
          )
        ) : (
          <div className="desk-stack min-w-0">
            <div className="desk-tools">
              <select
                className="max-w-full"
                aria-label="按能力方向回顾"
                value={value}
                onChange={(e) => select(e.target.value)}
              >
                <option value="all">全部学习问题</option>
                <option value="none">未归类</option>
                {skills.map((s) => (
                  <option key={s.id} value={s.id}>
                    {label(s)}
                  </option>
                ))}
              </select>
              {onNew && (
                <Button
                  size="sm"
                  onClick={() => {
                    setOpen(false);
                    onNew();
                  }}
                >
                  新建能力方向
                </Button>
              )}
            </div>
            <small>给普通笔记添加「能力方向」标签即可使用。移除标签后保留已有归类。</small>
            <TextInput
              aria-label="筛选学习问题"
              placeholder="问题标题、编号或原项目"
              value={filter}
              onChange={(e) => search(e.target.value)}
            />
            <small role="status">
              {visible.length} 个问题 · {visible.reduce((n, r) => n + r.attempts.length, 0)} 次尝试
            </small>
            <div className="max-h-80 overflow-auto">
              {visible.map((q) => (
                <details key={q.id} className="py-1 break-all">
                  <summary>
                    {q.project?.name ?? "无关联项目"} · {q.title} #{q.id} · {q.attempts.length} 次
                  </summary>
                  <div className="desk-stack min-w-0">
                    <Link to={"/notes?note=" + q.id} onClick={() => setOpen(false)}>
                      回到问题与反馈 →
                    </Link>
                    {q.attempts.map((a) => (
                      <Link key={a.id} to={"/notes?note=" + a.id} onClick={() => setOpen(false)}>
                        {new Date(a.createdAt).toLocaleDateString()} · 尝试 #{a.id}{" "}
                        {a.projectId ? " · 项目 #" + a.projectId : ""} ·{" "}
                        {a.assessment ? results[a.assessment] : "未自评"} ↗
                      </Link>
                    ))}
                    <Classify skills={skills} row={q} />
                  </div>
                </details>
              ))}
            </div>
          </div>
        ))}
    </details>
  );
}

import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "../../lib/api";
import type { Goal, Project } from "../../lib/types";
import { saveShortcut, useWritingDraft } from "../../hooks/useWritingDraft";
import { Button } from "../ui";
import { Textarea, TextInput } from "../ui/fields";
import { QueryError } from "../ui/query-error";

type Entry = {
  id: number;
  title: string;
  body: string;
  period: string;
  projectId: number | null;
  createdAt: string;
};
type Draft = {
  projectId: number;
  projectName: string;
  goalTitle: string;
  deadline: string | null;
  period: string;
  expected: number | null;
  action: string;
  text: string;
};

export function QuarterProjects({ goal, projects }: { goal: Goal; projects: Project[] }) {
  const [open, setOpen] = useState(false);
  const storage = useWritingDraft<Draft>("quarter");
  const key = String(goal.id);
  const [draft, setDraft] = useState(() => storage.read(key));
  const now = new Date();
  const [year, setYear] = useState(goal.deadline?.slice(0, 4) || String(now.getFullYear()));
  const [q, setQ] = useState(Math.ceil((Number(goal.deadline?.slice(5, 7)) || now.getMonth() + 1) / 3));
  const period = draft?.period ?? year + "-Q" + q;
  const url = "/goals/" + goal.id + "/commitments";
  const qc = useQueryClient();
  const history = useQuery({
    queryKey: ["goal-commitments", goal.id],
    queryFn: () => api.get<Entry[]>(url),
    enabled: open,
    staleTime: 0,
  });
  const rows = history.data ?? [];
  const latest = (id: number) => rows.find((n) => n.projectId === id && n.period === period);
  function snapshot(p: Project) {
    return {
      projectId: p.id,
      projectName: p.name,
      goalTitle: goal.title,
      deadline: goal.deadline ?? null,
      period,
      expected: latest(p.id)?.id ?? null,
    };
  }
  function update(value?: Draft) {
    setDraft(value);
    storage.write(key, value);
  }
  const project = projects.find((p) => p.id === draft?.projectId);
  const stale =
    draft &&
    (!project ||
      draft.projectName !== project.name ||
      draft.goalTitle !== goal.title ||
      draft.deadline !== (goal.deadline ?? null) ||
      draft.expected !== (latest(project.id)?.id ?? null));
  const save = useMutation({
    mutationFn: (data: Draft) => api.post(url, data),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["tasks", "week-projects"] }); },
    onSuccess: () => {
      update();
      toast.success("已记录季度决定");
      for (const name of ["goal-commitments", "notes", "wiki", "note-tags", "entity-links"])
        void qc.invalidateQueries({ queryKey: [name] });
    },
    onError: (err) => {
      toast.error(err.message);
      for (const name of ["goal-commitments", "goals", "projects", "entity-links"])
        void qc.invalidateQueries({ queryKey: [name] });
    },
  });
  const ready = history.isSuccess && !history.isFetching && !save.isPending && goal.stage !== "archived";
  function submit() {
    if (ready && draft && !stale && draft.text.trim()) save.mutate(draft);
  }
  return (
    <details className="plan-fold" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        季度项目 · KR #{goal.id}
        {draft ? " · 草稿" : ""}
      </summary>
      {open && (
        <div className="desk-stack min-w-0">
          {history.isError ? <QueryError retry={history.refetch} /> : !history.data ? "读取中…" : null}
          {!draft &&
            goal.stage !== "archived" &&
            (projects.length ? (
              <fieldset className="desk-stack plan-form min-w-0" disabled={!ready}>
                <div className="filter-bar">
                  <TextInput
                    type="number"
                    aria-label="承诺年份"
                    min={1000}
                    max={9999}
                    value={year}
                    onChange={(e) => setYear(e.target.value)}
                    style={{ width: 100 }}
                  />
                  {[1, 2, 3, 4].map((n) => (
                    <Button
                      key={n}
                      size="sm"
                      aria-pressed={n === q}
                      variant={n === q ? "primary" : undefined}
                      onClick={() => setQ(n)}
                    >
                      Q{n}
                    </Button>
                  ))}
                </div>
                {projects.map((p) => (
                  <div key={p.id} className="filter-bar">
                    <Button
                      size="sm"
                      disabled={!/^[1-9]\d{3}$/.test(year)}
                      onClick={() => update({ ...snapshot(p), action: latest(p.id) ? "调整" : "启动", text: "" })}
                    >
                      记录 · {p.name} #{p.id}
                    </Button>
                    {latest(p.id) && <Link to={"/notes?note=" + latest(p.id)!.id}>本季最近决定 ↗</Link>}
                  </div>
                ))}
              </fieldset>
            ) : (
              <small>关联项目后可记录季度决定</small>
            ))}
          {draft && (
            <fieldset disabled={save.isPending} className="desk-stack plan-form min-w-0">
              <b>
                {period} · {draft.projectName} #{draft.projectId}
              </b>
              <div className="filter-bar">
                {["启动", "延续", "调整", "结束"].map((a) => (
                  <Button
                    key={a}
                    size="sm"
                    aria-pressed={draft.action === a}
                    variant={draft.action === a ? "primary" : undefined}
                    onClick={() => update({ ...draft, action: a })}
                  >
                    {a}
                  </Button>
                ))}
              </div>
              <Textarea
                aria-label="季度决定依据与预期成果"
                placeholder="为什么这样决定？本季要交付什么？"
                maxLength={1200}
                value={draft.text}
                onChange={(e) => update({ ...draft, text: e.target.value })}
                onKeyDown={(e) => saveShortcut(e, submit)}
              />
              {stale && history.isSuccess && (
                <div role="alert">
                  关联或记录已变化，请核对后再保存。
                  {latest(draft.projectId) && (
                    <Link to={"/notes?note=" + latest(draft.projectId)!.id}>查看最新决定 ↗</Link>
                  )}
                  {project && (
                    <Button size="sm" disabled={!ready} onClick={() => update({ ...draft, ...snapshot(project) })}>
                      已核对 · 使用当前版本
                    </Button>
                  )}
                </div>
              )}
              <div className="filter-bar">
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!ready || !!stale || !draft.text.trim()}
                  onClick={submit}
                >
                  保存决定
                </Button>
                {storage.status(key, () => setDraft(undefined))}
              </div>
            </fieldset>
          )}
          {[...new Set(rows.map((n) => n.period))]
            .sort()
            .reverse()
            .map((label) => (
              <details key={label}>
                <summary>{label} · 历次决定</summary>
                {rows
                  .filter((n) => n.period === label)
                  .map((n) => (
                    <div key={n.id} className="desk-stack py-2">
                      <Link to={"/notes?note=" + n.id}>{n.title} ↗</Link>
                      <small>
                        {new Date(n.createdAt).toLocaleString()}{" "}
                        {n.projectId && <Link to={"/projects/" + n.projectId}>项目 #{n.projectId} ↗</Link>}
                      </small>
                      <p className="whitespace-pre-wrap break-words">{n.body}</p>
                    </div>
                  ))}
              </details>
            ))}
        </div>
      )}
    </details>
  );
}

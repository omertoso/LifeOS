import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import dayjs from "dayjs";
import { toast } from "sonner";
import { api } from "../../lib/api";
import type { Project } from "../../lib/types";
import { saveShortcut, useWritingDraft } from "../../hooks/useWritingDraft";
import { invalidateTaskQueries } from "./useTaskMutations";
import { Button } from "../ui";
import { TextInput } from "../ui/fields";
import { QueryError } from "../ui/query-error";

type Draft = {
  kind: "复述" | "练习" | "交付" | "重启" | "求助";
  title: string;
  dueDay: string;
  project?: { id: number; name: string } | null;
};
type Item = Pick<Draft, "project"> & {
  verdictId?: number;
  id: number;
  title: string;
  dueDay: string | null;
  doneAt: string | null;
};
const initial: Draft = { kind: "练习", title: "", dueDay: "" };
export function LearningSchedule({ question, verdictId }: { question: number; verdictId?: number }) {
  const blank: Draft = verdictId ? { ...initial, kind: "重启" } : initial;
  const [open, setOpen] = useState(false);
  const store = useWritingDraft<Draft>("practice-schedule");
  const key = verdictId ? question + ".verdict." + verdictId : String(question);
  const [draft, setDraft] = useState<Draft>(() => store.read(key) ?? blank);
  const qc = useQueryClient();
  const url = "/tasks/learning/" + question + "/schedule";
  const tasks = useQuery({
    queryKey: ["tasks", "learning-schedule", question],
    queryFn: () => api.get<Item[]>(url),
    enabled: open,
    staleTime: 0,
  });
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () => api.get<Project[]>("/projects"),
    enabled: open,
  });
  const options = projects.data?.filter((p) => p.status === "active" || p.status === "idea") ?? [];
  const stale = draft.project && !options.some((p) => p.id === draft.project?.id && p.name === draft.project.name);
  function update(patch: Partial<Draft>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    store.write(key, next);
  }
  const save = useMutation({
    mutationFn: () => api.post<{ task: Item; existing: boolean }>(url, { ...draft, verdictId }),
    onSuccess: async ({ task, existing }) => {
      store.write(key);
      setDraft(blank);
      toast.success((existing ? "已存在，未重复创建" : "已安排") + " · " + task.title);
      await Promise.all([
        invalidateTaskQueries(qc),
        qc.invalidateQueries({ queryKey: ["task-learning", task.id] }),
      ]);
    },
    onError: (e: Error) => {
      toast.error(e.message);
      void projects.refetch();
      void tasks.refetch();
    },
  });
  const today = dayjs().format("YYYY-MM-DD");
  const blocked =
    save.isPending ||
    !tasks.isSuccess ||
    !!stale ||
    draft.project === undefined ||
    !draft.title.trim() ||
    draft.dueDay < today;
  function submit() {
    if (!blocked) save.mutate();
  }
  return (
    <details className="plan-fold" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        {verdictId ? "从结论安排下一步" : "安排下一次实践"}
        {store.read(key) ? " · 草稿" : ""}
      </summary>
      {open && (
        <div className="desk-stack min-w-0">
          {tasks.isError ? (
            <QueryError retry={tasks.refetch} />
          ) : !tasks.data ? (
            <small>读取已有安排…</small>
          ) : null}
          {tasks.data?.map((t) => (
            <div className="desk-tools" key={t.id}>
              <Link className="break-all" to={"/tasks?focusTask=" + t.id}>
                {t.doneAt ? "已完成 · " : ""}
                {t.dueDay ?? "未排期"} · {t.title} · {t.project?.name ?? "独立任务"} ↗
              </Link>
              {t.verdictId && (
                <Link to={"/notes?note=" + t.verdictId}>
                  {t.verdictId === verdictId ? "本次结论" : "验证结论"} #{t.verdictId} ↗
                </Link>
              )}
            </div>
          ))}
          <fieldset
            className="desk-stack plan-form min-w-0"
            disabled={save.isPending}
            onKeyDown={(e) => {
              e.stopPropagation();
              saveShortcut(e, submit);
            }}
          >
            <div className="desk-tools">
              {(
                (verdictId
                  ? ["重启", "求助", "复述", "练习", "交付"]
                  : ["复述", "练习", "交付"]) as Draft["kind"][]
              ).map((kind) => (
                <Button
                  key={kind}
                  size="sm"
                  variant={kind === draft.kind ? "primary" : undefined}
                  aria-pressed={kind === draft.kind}
                  onClick={() => update({ kind })}
                >
                  {kind}
                </Button>
              ))}
            </div>
            <TextInput
              aria-label="实践任务标题"
              placeholder={verdictId ? "最小可执行的一步是什么？" : "换个场景，独立完成什么？"}
              maxLength={190}
              value={draft.title}
              onChange={(e) => update({ title: e.target.value })}
            />
            <TextInput
              type="date"
              aria-label="实践日期"
              min={today}
              value={draft.dueDay}
              onChange={(e) => update({ dueDay: e.target.value })}
            />
            {projects.isError && <QueryError retry={projects.refetch} />}
            <select
              className="min-w-0 w-full"
              aria-label="实践项目"
              value={draft.project === null ? "none" : stale ? "" : (draft.project?.id ?? "")}
              onChange={(e) => {
                const p = options.find((item) => item.id === Number(e.target.value));
                update({ project: p ? { id: p.id, name: p.name } : e.target.value === "none" ? null : undefined });
              }}
            >
              <option value="">选择项目或独立任务</option>
              <option value="none">独立任务</option>
              {options.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} #{p.id}
                </option>
              ))}
            </select>
            {stale && projects.isSuccess && (
              <small role="alert">原项目「{draft.project?.name}」已变化，请重新选择。</small>
            )}
            <small>创建一条待办，到期时在今日查看。完成任务后可另记尝试。</small>
            <div className="desk-tools">
              <Button size="sm" disabled={blocked} onClick={submit}>
                {verdictId ? "创建下一步待办" : "创建实践任务"}
              </Button>
              {store.status(key, () => setDraft(blank))}
            </div>
          </fieldset>
        </div>
      )}
    </details>
  );
}

import { LearningActions } from "./LearningActions";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { useWritingDraft, saveShortcut } from "../../hooks/useWritingDraft";
import { Textarea } from "../ui/fields";
import { Button } from "../ui";
import { QueryError } from "../ui/query-error";

type Goal = { id: number; title: string; version: number };
type Draft = { taskTitle: string; projectId: number | null; goal: Goal | null; text: string };
type Context = {
  verdictId?: number;
  questionId?: number;
  task: { title: string; projectId: number | null; project: { name: string } | null };
  goals: Goal[];
  rows: { id: number; body: string; createdAt: string; resolved: boolean }[];
};

export function TaskLearning({ id }: { id: number }) {
  const key = String(id);
  const storage = useWritingDraft<Draft>("task-learning");
  const [draft, setDraft] = useState(() => storage.read(key));
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const url = "/tasks/" + id + "/learning";
  const result = useQuery({
    queryKey: ["task-learning", id],
    queryFn: () => api.get<Context>(url),
    enabled: open,
    staleTime: 0,
  });
  const data = result.data;
  function update(value?: Draft) {
    setDraft(value);
    storage.write(key, value);
  }
  const mutation = useMutation({
    mutationFn: (value: Draft) => api.post(url, value),
    onSuccess: async () => {
      update();
      toast.success("学习问题已记录");
      await Promise.all(
        [
          "task-learning",
          "outcome",
          "reports",
          "notes",
          "note-tags",
          "entity-links",
          "wiki",
          "overview",
          "search",
        ].map((name) => qc.invalidateQueries({ queryKey: [name] })),
      );
    },
    onError: (err) => {
      toast.error(err.message);
      void result.refetch();
    },
  });
  const selected = data?.goals.find((g) => g.id === draft?.goal?.id);
  const stale =
    draft &&
    data &&
    (draft.taskTitle !== data.task.title ||
      draft.projectId !== data.task.projectId ||
      (draft.goal &&
        (!selected || selected.title !== draft.goal.title || selected.version !== draft.goal.version)));
  const blocked =
    !data || result.isError || result.isFetching || mutation.isPending || !!stale || !draft?.text.trim();
  function submit() {
    if (!blocked && draft) mutation.mutate(draft);
  }
  const current: Draft = {
    taskTitle: data?.task.title ?? "",
    projectId: data?.task.projectId ?? null,
    goal: null,
    text: "",
  };
  return (
    <details className="plan-fold" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>学习问题{draft ? " · 草稿" : ""}</summary>
      {open && (
        <div className="desk-stack min-w-0">
          {result.isError ? <QueryError retry={result.refetch} /> : !data ? <small>读取中…</small> : null}
          {(data || draft) && (
            <fieldset className="desk-stack min-w-0 plan-form" disabled={mutation.isPending}>
              <small>
                单独记录到已保存的任务 #{id} · {data?.task.title ?? draft?.taskTitle} {data?.task.project?.name}
              </small>
              <Textarea
                aria-label="学习问题"
                placeholder="哪里不会？下次想怎么试？"
                maxLength={1200}
                value={draft?.text ?? ""}
                onChange={(e) => update({ ...(draft ?? current), text: e.target.value })}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  saveShortcut(e, submit);
                }}
              />
              {stale ? (
                <div role="alert">
                  原任务「{draft?.taskTitle}」或成果记录已变化。
                  {draft?.goal && "原关联 KR #" + draft.goal.id + " · " + draft.goal.title}
                  <Button
                    size="sm"
                    disabled={result.isFetching || result.isError}
                    onClick={() => update({ ...current, text: draft?.text ?? "" })}
                  >
                    核对后保留文字，重新选择关联
                  </Button>
                </div>
              ) : (
                !!data?.goals.length && (
                  <select
                    aria-label="同步到成果卡点"
                    value={draft?.goal?.id ?? 0}
                    onChange={(e) =>
                      update({
                        ...(draft ?? current),
                        goal: data.goals.find((g) => g.id === Number(e.target.value)) ?? null,
                      })
                    }
                  >
                    <option value={0}>仅记录学习问题</option>
                    {data.goals.map((g) => (
                      <option key={g.id} value={g.id}>
                        同步卡点 · KR #{g.id} · {g.title}
                      </option>
                    ))}
                  </select>
                )
              )}
              <div className="desk-tools">
                <Button size="sm" disabled={blocked} onClick={submit}>
                  记录问题
                </Button>
                {storage.status(key, () => setDraft(undefined))}
              </div>
            </fieldset>
          )}
          {data?.verdictId && <Link to={"/notes?note="+data.verdictId}>查看行动对应的验证结论 ↗</Link>}
          {data?.questionId && <Link to={"/notes?note="+data.questionId}>回到学习问题，记录尝试 →</Link>}
          {data?.rows.map((row) => (
            <details key={row.id}>
              <summary className="break-all">
                {row.resolved ? "已解决 · " : ""}
                {row.body.slice(0, 42)}
              </summary>
              <p className="whitespace-pre-wrap break-all">{row.body}</p>
              <LearningActions question={row.id} />
              <Link to={"/notes?note=" + row.id}>
                {new Date(row.createdAt).toLocaleDateString()} · 查看原文 ↗
              </Link>
            </details>
          ))}
        </div>
      )}
    </details>
  );
}

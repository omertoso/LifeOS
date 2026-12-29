import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { saveShortcut, useWritingDraft } from "../../hooks/useWritingDraft";
import { Button } from "../ui";
import { Textarea } from "../ui/fields";
import { QueryError } from "../ui/query-error";

const labels = { attempt: "尝试", feedback: "反馈", resolution: "解决办法" };
type Kind = keyof typeof labels;
const assessments = { independent: "独立完成", assisted: "借助帮助完成", blocked: "仍未完成" };
type Assessment = keyof typeof assessments;
type Assignment = {
  id: number;
  title: string;
  dueDay: string | null;
  project: { id: number; name: string } | null;
};
const assignmentName = (t: Assignment) =>
  [
    t.project ? t.project.name + " #" + t.project.id : "独立任务",
    t.title + " #" + t.id,
    t.dueDay ?? "未排期",
  ].join(" · ");
type Draft = { kind: Kind; text: string; expected: string; task?: Assignment; assessment?: Assessment };
type Entry = {
  assessment?: Assessment;
  taskId?: number | null;
  projectId?: number | null;
  id: number;
  kind: Kind;
  createdAt: string;
  body: string;
};
type History = {
  rows: Entry[];
  expected: string;
  resolved: boolean;
  canResolve: boolean;
  goal: { id: number; title: string } | null;
};

export function LearningPractice({ question }: { question: number }) {
  const store = useWritingDraft<Draft>("practice");
  const key = String(question);
  const [draft, setDraft] = useState(() => store.read(key));
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const url = "/tasks/learning/" + question + "/practice";
  const query = useQuery({
    queryKey: ["task-learning", "practice", question],
    queryFn: () => api.get<History>(url),
    enabled: open,
    staleTime: 0,
  });
  const assignments = useQuery({
    queryKey: ["tasks", "learning-schedule", question],
    queryFn: () => api.get<Assignment[]>("/tasks/learning/" + question + "/schedule"),
    enabled: open,
    staleTime: 0,
  });
  const [compare, setCompare] = useState<number>();
  const selected = draft?.task;
  const current = assignments.data?.find((t) => t.id === selected?.id);
  const moved =
    selected &&
    assignments.isSuccess &&
    (!current ||
      current.title !== selected.title ||
      current.dueDay !== selected.dueDay ||
      current.project?.id !== selected.project?.id ||
      current.project?.name !== selected.project?.name);
  const data = query.data;
  const attempts = data?.rows.filter((r) => r.kind === "attempt") ?? [];
  const first = attempts[0],
    last = attempts.slice(1).find((r) => r.id === compare) ?? attempts[attempts.length - 1];
  function update(d?: Draft) {
    store.write(key, d);
    setDraft(d);
  }
  const save = useMutation({
    mutationFn: (entry: Draft) => api.post(url, entry),
    onSuccess: async () => {
      update();
      toast.success("已保存实践记录");
      await Promise.all(
        [
          "task-learning",
          "goals",
          "outcome",
          "reports",
          "overview",
          "notes",
          "note-tags",
          "wiki",
          "entity-links",
          "search",
        ].map((name) => qc.invalidateQueries({ queryKey: [name] })),
      );
    },
    onError: (error: Error) => {
      toast.error(error.message);
      void query.refetch();
      void assignments.refetch();
    },
  });
  const stale = !!draft && !!data && draft.expected !== data.expected;
  const kind = draft?.kind ?? "attempt";
  const allowed = (value: Kind) => value === "attempt" || (value === "feedback" ? !!first : !!data?.canResolve);
  const busy = save.isPending || !query.isSuccess || query.isFetching;
  const blocked =
    busy ||
    !!(selected && (!draft?.assessment || !assignments.isSuccess || assignments.isFetching || moved)) ||
    stale ||
    !draft?.text.trim() ||
    !allowed(kind);
  function submit() {
    if (draft && !blocked) save.mutate(draft);
  }
  function edit(patch: Partial<Draft>) {
    if (!data) return;
    update({
      kind,
      text: draft?.text ?? "",
      expected: draft?.expected ?? data.expected,
      task: draft?.task,
      assessment: draft?.assessment,
      ...patch,
    });
  }
  return (
    <details className="plan-fold" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>尝试与反馈{draft ? " · 草稿" : ""}</summary>
      {open && (
        <div className="desk-stack min-w-0">
          {query.isError ? <QueryError retry={query.refetch} /> : !data ? <small>读取实践记录…</small> : null}
          {first && last && first.id !== last.id && (
            <details>
              <summary>对照两次尝试 · 共 {attempts.length} 次</summary>
              <select
                aria-label="选择与首次对照的尝试"
                className="w-full min-w-0"
                value={last.id}
                onChange={(e) => setCompare(Number(e.target.value))}
              >
                {attempts.slice(1).map((r, i) => (
                  <option value={r.id} key={r.id}>
                    第 {i + 2} 次 · {new Date(r.createdAt).toLocaleDateString()}{" "}
                    {r.projectId ? "项目 #" + r.projectId : ""} {r.assessment ? assessments[r.assessment] : ""}
                  </option>
                ))}
              </select>
              {first.projectId && last.projectId && first.projectId !== last.projectId && (
                <small>跨项目对照 · 以当时记录为准</small>
              )}
              <div className="grid gap-2 sm:grid-cols-2">
                {[first, last].map((r) => (
                  <div key={r.id} className="min-w-0">
                    <strong>
                      {r.id === first.id ? "首次" : "对照"} · {new Date(r.createdAt).toLocaleDateString()}
                    </strong>
                    <p className="whitespace-pre-wrap break-all">{r.body}</p>
                  </div>
                ))}
              </div>
            </details>
          )}
          {data && (
            <div className="max-h-60 overflow-auto">
              {data.rows.map((r) => (
                <details key={r.id}>
                  <summary className="break-all">
                    {labels[r.kind]}
                    {r.assessment ? " · " + assessments[r.assessment] : ""} ·{" "}
                    {new Date(r.createdAt).toLocaleDateString()} · {r.body.slice(0, 32)}
                  </summary>
                  <p className="whitespace-pre-wrap break-all">{r.body}</p>
                  {r.taskId && assignments.data?.some((t) => t.id === r.taskId) && (
                    <Link className="mr-3" to={"/tasks?focusTask=" + r.taskId}>
                      查看当前任务 ↗
                    </Link>
                  )}
                  <Link to={"/notes?note=" + r.id}>查看原始记录 ↗</Link>
                </details>
              ))}
            </div>
          )}
          {data && (
            <fieldset
              className="desk-stack plan-form min-w-0"
              disabled={save.isPending}
              onKeyDown={(e) => {
                e.stopPropagation();
                saveShortcut(e, submit);
              }}
            >
              <div className="desk-tools">
                {(["attempt", "feedback", "resolution"] as const).map((k) => (
                  <Button
                    key={k}
                    size="sm"
                    disabled={stale || !allowed(k)}
                    aria-pressed={kind === k}
                    variant={kind === k ? "primary" : undefined}
                    onClick={() => {
                      if (k !== kind) edit({ kind: k, task: undefined, assessment: undefined });
                    }}
                  >
                    {k === "attempt" && first ? "再次尝试" : labels[k]}
                  </Button>
                ))}
              </div>
              {data.resolved ? (
                <small>已解决，仍可继续尝试。</small>
              ) : !data.canResolve ? (
                <small>关联成果不可用，暂不能标记解决。</small>
              ) : (
                kind === "resolution" && (
                  <small>
                    {data.goal
                      ? "同步解决 KR #" + data.goal.id + "「" + data.goal.title + "」下的卡点"
                      : "仅解决当前问题"}
                    ，不改变任务状态。
                  </small>
                )
              )}
              {kind === "attempt" && (
                <>
                  {assignments.isError && <QueryError retry={assignments.refetch} />}
                  {(!!assignments.data?.length || selected) && (
                    <select
                      aria-label="关联实践任务"
                      className="w-full min-w-0"
                      value={moved ? "old" : (selected?.id ?? "")}
                      onChange={(e) => {
                        const item = assignments.data?.find((t) => t.id === Number(e.target.value));
                        edit({
                          task: item
                            ? { id: item.id, title: item.title, dueDay: item.dueDay, project: item.project }
                            : undefined,
                          assessment: undefined,
                        });
                      }}
                    >
                      <option value="">不关联实践任务</option>
                      {moved && (
                        <option value="old" disabled>
                          原安排已变化，请重新选择
                        </option>
                      )}
                      {assignments.data?.map((t) => (
                        <option key={t.id} value={t.id}>
                          {assignmentName(t)}
                        </option>
                      ))}
                    </select>
                  )}
                  {moved && <small role="alert">原安排 · {assignmentName(selected)}</small>}
                  <select
                    className="w-full min-w-0"
                    aria-label="实际尝试结果"
                    value={draft?.assessment ?? ""}
                    onChange={(e) => edit({ assessment: (e.target.value || undefined) as Assessment | undefined })}
                  >
                    <option value="">{selected ? "请选择实际结果" : "自评（可选）"}</option>
                    {Object.entries(assessments).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                  {selected && <small>保留当时的任务和项目，不改变完成状态。</small>}
                </>
              )}
              <Textarea
                maxLength={1500}
                aria-label={"记录" + labels[kind]}
                value={draft?.text ?? ""}
                onChange={(e) => edit({ text: e.target.value })}
                placeholder={
                  kind === "feedback"
                    ? "收到了什么反馈？下次要改哪里？"
                    : kind === "resolution"
                      ? "什么方法解决了问题？如何验证？"
                      : first
                        ? "这次做了什么调整？哪里仍需要帮助？"
                        : "试了什么？实际结果如何？"
                }
              />
              {stale && (
                <div role="alert">
                  记录已变化，请先核对上方历史。
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => edit({ expected: data.expected, kind: allowed(kind) ? kind : "attempt" })}
                  >
                    {allowed(kind) ? "已核对，保留草稿" : "保留文字，转为尝试草稿"}
                  </Button>
                </div>
              )}
              <div className="desk-tools">
                <Button size="sm" disabled={blocked} onClick={submit}>
                  {kind === "resolution" ? "保存并标记解决" : "保存" + labels[kind]}
                </Button>
                {store.status(key, () => setDraft(undefined))}
              </div>
            </fieldset>
          )}
        </div>
      )}
    </details>
  );
}

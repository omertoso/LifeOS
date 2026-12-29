import { useDecisionDraft, storeDecision, type Draft, type Snapshot } from "./decisionDrafts";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { saveShortcut } from "../../hooks/useWritingDraft";
import { Button } from "../ui";
import { ConfirmAction, WorkspaceDialog } from "../ui/overlays";
import { Textarea } from "../ui/fields";

export type DecisionRecord = { id: number; project: number | null; title: string; createdAt: string };
const choices = ["保留", "缩小", "推迟"];

export function WeekDecision({
  snapshot,
  name,
  skipped,
  last,
}: {
  snapshot: Snapshot;
  name: string;
  skipped: boolean;
  last?: DecisionRecord;
}) {
  const key = snapshot.monday + "." + snapshot.project;
  const saved = useDecisionDraft(key);
  const [draft, setDraft] = useState<Draft>();

  const qc = useQueryClient();
  const stale =
    draft &&
    (draft.revision !== snapshot.revision ||
      draft.previous !== snapshot.previous ||
      draft.minutes !== snapshot.minutes ||
      draft.missing !== snapshot.missing ||
      draft.available !== snapshot.available);
  function change(patch: Partial<Draft>) {
    if (!draft) return;
    const next = { ...draft, ...patch, name };
    storeDecision(key, next);
    setDraft(next);
  }
  const save = useMutation({
    mutationFn: (value: Draft) => api.post("/workbench/week-decisions", value),
    onSuccess: async () => {
      storeDecision(key);
      setDraft(undefined);
      toast.success("已保存决定，排期未变");
      await Promise.all(
        ["tasks", "notes", "note-tags", "wiki", "search"].map((k) => qc.invalidateQueries({ queryKey: [k] })),
      );
    },
    onError: (e: Error) => {
      toast.error(e.message);
      void qc.invalidateQueries({ queryKey: ["tasks", "week-projects"] });
    },
  });
  const blocked = !!stale || !draft?.reason.trim() || save.isPending;
  const submit = () => {
    if (draft && !blocked) save.mutate(draft);
  };
  return (
    <div className="desk-tools">
      {last && <Link to={"/notes?note=" + last.id}>上次决定 · {last.title} ↗</Link>}
      <Button
        size="sm"
        disabled={save.isPending}
        ariaLabel={"记录取舍 " + name}
        onClick={() => setDraft(saved ?? { ...snapshot, choice: skipped ? "推迟" : "保留", reason: "" })}
      >
        {saved ? "继续草稿" : "记录取舍"}
      </Button>
      {draft && (
        <WorkspaceDialog
          open
          title={"本周取舍 · " + name}
          onCancel={() => setDraft(undefined)}
          onOk={submit}
          okText="保存决定"
          confirmLoading={save.isPending}
          okButtonProps={{ disabled: blocked }}
        >
          <fieldset disabled={save.isPending} className="desk-stack min-w-0 plan-form">
            <small>
              当前已知估时 {snapshot.minutes} 分钟 · {snapshot.missing} 项未估时 · 本周可用{" "}
              {snapshot.available === null ? "未设定" : snapshot.available + " 分钟"}
            </small>
            <label>
              本周决定
              <select value={draft.choice} onChange={(e) => change({ choice: e.target.value })}>
                {choices.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <Textarea
              aria-label="项目取舍理由"
              maxLength={800}
              rows={4}
              placeholder="保留什么、放下什么？为什么？"
              value={draft.reason}
              onChange={(e) => change({ reason: e.target.value })}
              onKeyDown={(e) => saveShortcut(e, submit)}
            />
            {stale && (
              <div role="alert">
                <p>项目或试算已变化。草稿记录的估时为 {draft.minutes} 分钟。</p>
                {last && <Link to={"/notes?note=" + last.id}>查看最新决定 →</Link>}
                <Button size="sm" onClick={() => change(snapshot)}>
                  已核对，采用当前数据
                </Button>
              </div>
            )}
            <small>追加一篇项目笔记，保留原决定，不会修改任务或日历。</small>
            {saved && (
              <ConfirmAction
                title="丢弃这份草稿？"
                okText="丢弃"
                onConfirm={() => {
                  storeDecision(key);
                  setDraft(undefined);
                }}
              >
                <Button size="sm">丢弃草稿</Button>
              </ConfirmAction>
            )}
          </fieldset>
        </WorkspaceDialog>
      )}
    </div>
  );
}

export function DecisionHistory({ rows }: { rows: DecisionRecord[] }) {
  if (!rows.length) return null;
  return (
    <details>
      <summary>本周决定 · {rows.length}</summary>
      <div className="grid gap-2 py-2 max-h-48 overflow-auto break-all">
        {rows.map((row) => (
          <div key={row.id} className="desk-tools">
            <Link to={"/notes?note=" + row.id}>
              {new Date(row.createdAt).toLocaleString()} · {row.title} ↗
            </Link>
            {row.project && <Link to={"/projects/" + row.project}>查看项目 →</Link>}
          </div>
        ))}
      </div>
    </details>
  );
}

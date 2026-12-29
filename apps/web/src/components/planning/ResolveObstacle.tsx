import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWritingDraft, saveShortcut } from "../../hooks/useWritingDraft";
import { api } from "../../lib/api";
import { Button } from "../ui";
import { WorkspaceDialog } from "../ui/overlays";
import { Textarea } from "../ui/fields";
import { QueryError } from "../ui/query-error";

type Entry = { id: number; kind: string; body: string; version: number; updatedAt: string; resolved?: boolean };
type Draft = { text: string; updatedAt: string; version: number };

export function ResolveObstacle({
  goal,
  obstacle,
  resolved,
  label,
}: {
  goal: number;
  obstacle: number;
  resolved: boolean;
  label: string;
}) {
  const [open, show] = useState(false);
  const key = goal + "." + obstacle;
  const cache = useWritingDraft<Draft>("review.resolution");
  const [draft, setDraft] = useState(() => cache.read(key));
  const qc = useQueryClient();
  const url = "/goals/" + goal + "/outcome";
  const history = useQuery({
    queryKey: ["outcome", goal],
    queryFn: () => api.get<Entry[]>(url),
    enabled: open,
    staleTime: 0,
  });
  const item = history.data?.find((r) => r.id === obstacle && r.kind === "obstacle");
  const version = history.data?.[0]?.version;
  const stale = draft && (draft.updatedAt !== item?.updatedAt || draft.version !== version);
  const closed = resolved || item?.resolved || !item;
  function change(text: string) {
    const value = text && item && version ? { text, updatedAt: item.updatedAt, version } : undefined;
    setDraft(value);
    cache.write(key, value);
  }
  const save = useMutation({
    mutationFn: () =>
      api.post(url, {
        kind: "resolution",
        text: draft?.text,
        version: draft?.version,
        proofId: obstacle,
        proofVersion: draft?.updatedAt,
      }),
    onSuccess: () => {
      change("");
      show(false);
      toast.success("解决办法已记入目标");
      for (const k of ["task-learning","reports", "outcome", "notes", "note-tags", "overview", "entity-links"])
        void qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (error: Error) => {
      toast.error(error.message);
      void history.refetch();
    },
  });
  if (resolved && !draft) return null;
  const blocked =
    closed || stale || !draft?.text.trim() || history.isFetching || history.isError || save.isPending;
  const submit = () => {
    if (!blocked) save.mutate();
  };
  return (
    <>
      <Button size="sm" onClick={() => show(true)} ariaLabel={(draft ? "继续草稿 " : "解决卡点 ") + label}>
        {draft ? "继续草稿" : "解决卡点"}
      </Button>
      <WorkspaceDialog
        open={open}
        title="解决卡点"
        onCancel={() => show(false)}
        onOk={submit}
        confirmLoading={save.isPending}
        okText="记录解决办法"
        okButtonProps={{ disabled: blocked }}
      >
        <div className="desk-stack">
          {history.isError ? (
            <QueryError retry={history.refetch} />
          ) : !history.data ? (
            <small>正在核对卡点…</small>
          ) : (
            <p className="max-h-40 overflow-auto whitespace-pre-wrap break-all">{item?.body ?? label}</p>
          )}
          {history.data &&
            (closed ? (
              <small role="alert">卡点已解决或移除，可复制保留的草稿。</small>
            ) : (
              stale && (
                <div role="alert">
                  记录已更新，请核对原文。
                  <Button size="sm" onClick={() => change(draft.text)}>
                    已核对最新记录
                  </Button>
                </div>
              )
            ))}
          <Textarea
            rows={4}
            maxLength={2000}
            aria-label="解决办法"
            placeholder="什么做法有效？下次如何复用？"
            value={draft?.text ?? ""}
            readOnly={!!(closed || stale || history.isFetching || save.isPending)}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => saveShortcut(e, submit)}
          />
          {!save.isPending && cache.status(key, () => setDraft(undefined))}
        </div>
      </WorkspaceDialog>
    </>
  );
}

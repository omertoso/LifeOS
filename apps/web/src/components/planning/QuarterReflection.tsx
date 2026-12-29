import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { api } from "../../lib/api";
import type { QuarterResult } from "../../lib/types";
import { saveShortcut, useWritingDraft } from "../../hooks/useWritingDraft";
import { Button } from "../ui";
import { Textarea } from "../ui/fields";

type Draft = { version: string; choice: string; insight: string; cost: string; reason: string };
type Props = { period: string; row: QuarterResult; version: string; disabled: boolean };
export function QuarterReflection({ period, row, version, disabled }: Props) {
  const key = period + "." + row.id;
  const store = useWritingDraft<Draft>("quarter-reflection");
  const [draft, setDraft] = useState(() => store.read(key));
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const value = draft ?? { version, choice: "", insight: "", cost: "", reason: "" };
  function edit(patch: Partial<Draft>) {
    const next = { ...value, ...patch };
    setDraft(next);
    store.write(key, next);
  }
  const save = useMutation({
    mutationFn: () => api.post("/reports/quarter-review", { period, goal: row.id, ...value }),
    onSuccess: async () => {
      setDraft(undefined);
      store.write(key);
      setOpen(false);
      toast.success("已追加季度判断，目标状态未改变");
      await Promise.all(
        ["reports", "notes", "note-tags", "search", "entity-links"].map((name) =>
          qc.invalidateQueries({ queryKey: [name] }),
        ),
      );
    },
    onError: (e: Error) => {
      toast.error(e.message);
      void qc.invalidateQueries({ queryKey: ["reports"] });
    },
  });
  const stale = value.version !== version;
  const stop = value.choice === "主动停止";
  const blocked =
    disabled ||
    save.isPending ||
    stale ||
    !value.insight.trim() ||
    !value.choice ||
    (stop && !value.reason.trim());
  function submit() {
    if (!blocked) save.mutate();
  }
  return (
    <div className="desk-stack min-w-0">
      {row.history?.map((n) => (
        <Link key={n.id} to={"/notes?note=" + n.id}>
          {new Date(n.createdAt).toLocaleDateString()} · {n.title} ↗
        </Link>
      ))}
      <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="plan-fold">
        <summary>记录季度判断{draft ? " · 草稿" : ""}</summary>
        {open && (
          <fieldset
            className="desk-stack plan-form min-w-0"
            disabled={save.isPending}
            onKeyDown={(e) => saveShortcut(e, submit)}
          >
            <label>
              哪些探索值得保留？
              <Textarea
                value={value.insight}
                maxLength={1000}
                onChange={(e) => edit({ insight: e.target.value })}
              />
            </label>
            <label>
              实际代价（选填）
              <Textarea value={value.cost} maxLength={500} onChange={(e) => edit({ cost: e.target.value })} />
            </label>
            <select aria-label="季度判断" value={value.choice} onChange={(e) => edit({ choice: e.target.value })}>
              <option value="">选择下一步</option>
              {["延续", "调整", "主动停止", "暂不决定"].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <label>
              {stop ? "为什么决定停止？" : "判断依据（选填）"}
              <Textarea value={value.reason} maxLength={500} onChange={(e) => edit({ reason: e.target.value })} />
            </label>
            <small>将判断和证据摘要另存为笔记，保留历次判断，不改变目标状态。</small>
            {stale && (
              <div role="alert">
                季度记录已变化，请重新核对上方证据。
                <Button size="sm" disabled={disabled} onClick={() => edit({ version })}>
                  已核对，采用最新证据
                </Button>
              </div>
            )}
            <div className="desk-tools">
              <Button size="sm" disabled={blocked} onClick={submit}>
                追加判断
              </Button>
              {store.status(key, () => setDraft(undefined))}
            </div>
          </fieldset>
        )}
      </details>
    </div>
  );
}

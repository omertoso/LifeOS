import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { localDay } from "@lifeos/shared";
import { api } from "../../lib/api";
import { duration } from "../../lib/duration";
import { Button } from "../ui";
import { WorkspaceDialog } from "../ui/overlays";
import { TextInput, Textarea } from "../ui/fields";
import { useWritingDraft } from "../../hooks/useWritingDraft";

export type AreaWeekRecord = {
  monday: string;
  version: number;
  note: number;
  updatedAt: string | null;
  plan: { ideal: number; protectedMinutes: number; reason: string } | null;
};
type Draft = {
  monday: string;
  expectedNote: string | null;
  ideal: string;
  floor: string;
  reason: string;
  expected: number | null;
  areaVersion: string;
};
type Props = {
  area: { id: number; archived: boolean; updatedAt: string };
  weeks: AreaWeekRecord[];
  sessions: { started: string; seconds: number }[];
};

export function AreaWeek({ area, weeks, sessions }: Props) {
  const now = new Date();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const monday = localDay(start);
  const current = weeks.find((w) => w.monday === monday);
  const total = sessions.reduce((sum, s) => {
    const at = new Date(s.started);
    return sum + (at >= start && at <= now ? s.seconds : 0);
  }, 0);
  const plan = current?.plan;
  const key = area.id + "." + monday;
  const cache = useWritingDraft<Draft>("area-week");
  const qc = useQueryClient();
  const [draft, set] = useState<Draft>();
  const expected = current?.version ?? null;
  const expectedNote = current?.updatedAt ?? null;
  const stale =
    draft &&
    (draft.expectedNote !== expectedNote || draft.areaVersion !== area.updatedAt || draft.expected !== expected);
  function edit() {
    set(
      cache.read(key) ?? {
        monday,
        expectedNote,
        expected,
        areaVersion: area.updatedAt,
        ideal: String(plan?.ideal ?? ""),
        floor: String(plan?.protectedMinutes ?? 0),
        reason: plan?.reason ?? "",
      },
    );
  }
  function change(patch: Partial<Draft>) {
    if (!draft) return;
    const next = { ...draft, ...patch };
    set(next);
    cache.write(area.id + "." + draft.monday, next);
  }
  const save = useMutation({
    mutationFn: () =>
      api.post("/workbench/areas/" + area.id + "/week", {
        monday: draft!.monday,
        expectedNote: draft!.expectedNote,
        expected: draft!.expected,
        areaVersion: draft!.areaVersion,
        ideal: Number(draft!.ideal),
        protectedMinutes: Number(draft!.floor),
        reason: draft!.reason,
      }),
    onSuccess: () => {
      cache.write(area.id + "." + draft!.monday);
      set(undefined);
      toast.success("本周投入已保存");
      for (const k of ["notes", "entity-links", "note-tags", "reports"])
        void qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e: Error) => {
      toast.error(e.message);
      void qc.invalidateQueries({ queryKey: ["entity-links", "area", area.id] });
      void qc.invalidateQueries({ queryKey: ["notes", "areas"] });
    },
  });
  const valid =
    draft &&
    draft.monday === monday &&
    !stale &&
    draft.reason.trim() &&
    [draft.ideal, draft.floor].every((v) => /^\d+$/.test(v) && Number(v) <= 10080) &&
    Number(draft.floor) <= Number(draft.ideal);
  return (
    <section className="plan-strip" aria-label="本周投入">
      <div className="grid gap-2 min-w-0 flex-1">
        <div className="desk-tools">
          <strong>本周投入</strong>
          <span>已记录专注 {duration(total)}</span>
          {!area.archived && (
            <Button size="sm" onClick={edit}>
              {current ? "调整投入" : "设定投入"}
            </Button>
          )}
        </div>
        {plan && (
          <>
            <div className="desk-tools">
              <span>理想 {duration(plan.ideal * 60)}</span>
              <span>保底 {duration(plan.protectedMinutes * 60)}</span>
              {total < plan.protectedMinutes * 60 && (
                <strong>距保底还差 {duration(plan.protectedMinutes * 60 - total)}</strong>
              )}
            </div>
            <p className="break-all whitespace-pre-wrap text-sm">{plan.reason}</p>
          </>
        )}
        {current && !plan && <Link to={"/notes?note=" + current.note}>原笔记格式已变动，查看原文 →</Link>}
        <small>从周一按开始时间统计，仅含关联的专注记录。跨领域共享时间不可直接相加。</small>
        {!!weeks.length && (
          <details>
            <summary className="cursor-pointer">查看历次安排</summary>
            <div className="grid gap-2 py-2 max-h-48 overflow-auto">
              {weeks.map((w) => (
                <Link key={w.version} className="break-all" to={"/notes?note=" + w.note}>
                  {w.monday} 起 · {w.plan ? w.plan.reason : "查看原文"} →
                </Link>
              ))}
            </div>
          </details>
        )}
      </div>
      {draft && (
        <WorkspaceDialog
          open
          title="本周投入"
          onCancel={() => set(undefined)}
          okText="保存安排"
          confirmLoading={save.isPending}
          okButtonProps={{ disabled: !valid }}
          onOk={() => {
            if (valid && !save.isPending) save.mutate();
          }}
        >
          <fieldset className="desk-stack min-w-0" disabled={save.isPending}>
            <label>
              理想投入（分钟）
              <TextInput
                type="number"
                min={0}
                max={10080}
                value={draft.ideal}
                onChange={(e) => change({ ideal: e.target.value })}
              />
            </label>
            <label>
              要守住的最低投入（分钟）
              <TextInput
                type="number"
                min={0}
                max={10080}
                value={draft.floor}
                onChange={(e) => change({ floor: e.target.value })}
              />
            </label>
            {Number(draft.floor) > Number(draft.ideal) && <small role="alert">保底不能高于理想投入</small>}
            <label>
              取舍理由
              <Textarea
                rows={3}
                maxLength={500}
                placeholder="为什么值得留出这段时间？"
                value={draft.reason}
                onChange={(e) => change({ reason: e.target.value })}
              />
            </label>
            {draft.monday !== monday && <small role="alert">已进入新的一周，请复制草稿后重新打开。</small>}
            {stale && (
              <div role="alert">
                安排已变化，请核对当前记录。
                <p className="break-all">
                  {plan
                    ? "理想 " + plan.ideal + " 分钟，保底 " + plan.protectedMinutes + " 分钟 · " + plan.reason
                    : "暂无可读安排"}
                </p>
                <Button size="sm" onClick={() => change({ expected, expectedNote, areaVersion: area.updatedAt })}>
                  已核对，保留我的草稿
                </Button>
              </div>
            )}
            <small>每次保存都会生成一篇独立笔记，保留此前的安排。</small>
            {cache.status(area.id + "." + draft.monday, () => set(undefined))}
          </fieldset>
        </WorkspaceDialog>
      )}
    </section>
  );
}

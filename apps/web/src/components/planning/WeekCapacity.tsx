import { ProjectCapacity } from "./ProjectCapacity";
import { useState } from "react";
import { Link } from "react-router-dom";
import { duration } from "../../lib/duration";
import { readLocal, writeLocal } from "../../lib/local";
import { TextInput } from "../ui/fields";
import { Button } from "../ui";

export type CapacityArea = {
  id: number;
  title: string;
  archived: boolean;
  week?: string;
  allocation?: { note: number; ideal: number | null; floor: number | null } | null;
};
type Budget = { fixed: string; rest: string };
const empty = { fixed: "", rest: "" };
const time = (minutes: number) => duration(minutes * 60);

function minutes(hours: string) {
  if (typeof hours !== "string" || !/^\d{1,3}(\.\d{1,2})?$/.test(hours)) return null;
  return Math.round(Number(hours) * 60);
}

export function savedCapacity(monday:string){
 const budget=readLocal<Budget>("areas.capacity."+monday,empty);
 const fixed=minutes(budget.fixed),rest=minutes(budget.rest);
 return fixed===null||rest===null ? null : 10080-fixed-rest;
}

export function WeekCapacity({ areas, monday,onSaved }: { areas: CapacityArea[]; monday: string; onSaved?:(minutes:number)=>void }) {
  const [expanded, setExpanded] = useState(false);
  const key = "areas.capacity." + monday;
  const [saved, setSaved] = useState(() => readLocal<Budget>(key, empty));
  const [draft, setDraft] = useState(saved);
  const fixed = minutes(draft.fixed);
  const rest = minutes(draft.rest);
  const available = fixed === null || rest === null ? null : 7 * 24 * 60 - fixed - rest;
  const dirty = saved.fixed !== draft.fixed || saved.rest !== draft.rest;
  const ordered = [...areas].sort((a, b) => (b.allocation?.ideal ?? -1) - (a.allocation?.ideal ?? -1));
  let ideal = 0,
    floor = 0,
    count = 0;
  for (const { allocation } of areas) {
    if (!allocation || allocation.ideal == null || allocation.floor == null) continue;
    ideal += allocation.ideal;
    floor += allocation.floor;
    count++;
  }
  function save() {
    if (available == null || available < 0) return;
    writeLocal(key, draft);
    const actual = readLocal<Budget>(key, empty);
    if (actual.fixed === draft.fixed && actual.rest === draft.rest) {
      setSaved(actual);
      onSaved?.(available);
    }
  }
  const summary =
    available == null
      ? "设置固定责任与休息"
      : available < 0
        ? "固定时间超过一周 " + time(-available)
        : count === 0
          ? "可用 " + time(available) + " · 暂无可计入安排"
          : floor > available
            ? "保底超出 " + time(floor - available)
            : ideal > available
              ? "理想投入超出 " + time(ideal - available)
              : "已填计划后剩余 " + time(available - ideal);
  return (
    <details className="plan-fold" onToggle={(e) => setExpanded(e.currentTarget.open)}>
      <summary className="cursor-pointer break-words">
        本周时间 · {summary}　
        <small>
          {count}/{areas.length} 个领域已计入{dirty ? " · 试算中" : ""}
        </small>
      </summary>
      <div className="grid gap-3 mt-3">
        <small>{monday} 起，按一周 168 小时试算。固定责任、休息和各领域投入请勿重复填写。</small>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <label className="grid gap-1 flex-1 min-w-[120px]">
            固定责任（小时）
            <TextInput
              type="number"
              min={0}
              max={168}
              step="0.01"
              required
              value={draft.fixed}
              onChange={(e) => setDraft({ ...draft, fixed: e.target.value })}
            />
          </label>
          <label className="grid gap-1 flex-1 min-w-[120px]">
            睡眠与休息（小时）
            <TextInput
              type="number"
              min={0}
              max={168}
              step="0.01"
              required
              value={draft.rest}
              onChange={(e) => setDraft({ ...draft, rest: e.target.value })}
            />
          </label>
          <Button variant="primary" type="submit" disabled={!dirty || available == null || available < 0}>
            保存到本机
          </Button>
          {dirty && (
            <Button size="sm" onClick={() => setDraft(saved)}>
              取消试算
            </Button>
          )}
        </form>
        <div aria-live="polite" className="desk-tools">
          {available != null && available >= 0 && <strong>可用 {time(available)}</strong>}
          <span>理想 {time(ideal)}</span>
          <span>保底 {time(floor)}</span>
          {available != null && available < 0 && <strong>固定责任与休息合计不能超过 168 小时</strong>}
          {available != null && available >= 0 && ideal > available && (
            <strong>
              需调整 {time(ideal - available)}，其中最多可在保底以上缩减 {time(ideal - floor)}
            </strong>
          )}
        </div>
        {expanded && <ProjectCapacity monday={monday} areas={areas} available={available} />}
        <small>只汇总各领域本周最新安排。未填写或无法读取的领域不计入。调整前可先对比能缩减的时间。</small>
        {ordered.map(({ id, title, allocation: a }) => (
          <Link key={id} to={"/areas?area=" + id} className="flex justify-between flex-wrap gap-1 break-all">
            <span>{title} ↗</span>
            <span>
              {!a
                ? "未安排"
                : a.ideal == null || a.floor == null
                  ? "需核对原文"
                  : "理想 " + time(a.ideal) + " · 保底 " + time(a.floor) + " · 可缩减 " + time(a.ideal - a.floor)}
            </span>
          </Link>
        ))}
      </div>
    </details>
  );
}

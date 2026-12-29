import { QuarterReflection } from "./QuarterReflection";
import { useState } from "react";
import { Link } from "react-router-dom";
import type { QuarterResult, QuarterMeasurement } from "../../lib/types";
import { duration } from "../../lib/duration";
import { Panel, Button } from "../ui";

const labels: Record<string, string> = {
  plan: "原始起点与标准",
  confirm: "达成确认",
  work: "作品",
  feedback: "反馈",
  obstacle: "卡点",
  resolution: "解决办法",
};
function measurement(record: QuarterMeasurement | null) {
  return record
    ? record.valueAfter + " · " + new Date(record.createdAt).toLocaleDateString() + " · 流水 #" + record.id
    : "无历史数值";
}
export function QuarterEvidence({
  period,
  rows,
  append,
  disabled,
}: {
  period: string;
  rows: QuarterResult[];
  append: (line: string) => void;
  disabled: boolean;
}) {
  const [all, setAll] = useState(false);
  const visible = all ? rows : rows.filter((r) => r.changed);
  if (!rows.length) return null;
  return (
    <div className="min-w-0 col-span-full">
      <Panel title="季度结果与投入" count={visible.length}>
        <div className="desk-stack">
          <small>
            按当时的进度流水比较，不套用现在的目标值和单位。专注按开始日期归季，仅计直接关联此结果的记录，不能代表全部投入。
          </small>
          <label>
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />{" "}
            包含本季无新增记录的结果
          </label>
          {!visible.length && <p>本季没有新增结果或证据。</p>}
          {visible.map((r) => {
            const focus = r.records.filter((e) => e.seconds !== null);
            const time = focus.length ? duration(focus.reduce((s, n) => s + (n.seconds ?? 0), 0)) : "未记录";
            const plan = r.records.find((n) => n.kind === "plan");
            const confirms = r.records.filter((n) => n.kind === "confirm");
            const before = r.created ? "本季新建" : measurement(r.opening);
            const after = measurement(r.last);
            const status = confirms.length
              ? "本季有达成确认"
              : r.last && r.last.id !== r.opening?.id
                ? "本季有进度流水"
                : "本季无新增进度流水";
            const line =
              "KR #" +
              r.id +
              " · " +
              r.title.replace(/[\r\n]+/g, " ") +
              " ｜ " +
              before +
              " → " +
              after +
              " ｜ 关联专注 " +
              time +
              (plan ? " ｜ 原始标准 #" + plan.id : "") +
              (confirms.length ? " ｜ 达成确认 " + confirms.map((e) => "#" + e.id).join("、") : "");
            return (
              <details key={r.id} className="py-2 break-all">
                <summary>
                  {r.title} #{r.id} · {status} · 专注 {time}
                </summary>
                <div className="grid gap-2 py-2 sm:grid-cols-2">
                  <div>
                    <strong>季初前最后记录</strong>
                    <p>{before}</p>
                  </div>
                  <div>
                    <strong>截至本季最后记录</strong>
                    <p>{after}</p>
                  </div>
                </div>
                {!plan && <small>未找到原始成功标准。</small>}
                <div className="desk-tools">
                  {r.records.map((e) => (
                    <Link key={e.id} to={"/notes?note=" + e.id}>
                      {labels[e.kind] ?? "记录"} #{e.id}
                      {e.seconds !== null ? " · " + duration(e.seconds) : ""} ↗
                    </Link>
                  ))}
                </div>
                <div className="desk-tools">
                  <Link to={"/goals?focus=" + r.id}>查看当前 KR →</Link>
                  <Button size="sm" disabled={disabled} onClick={() => append(line)}>
                    引用到季度复盘
                  </Button>
                </div>
                {r.version && (
                  <QuarterReflection period={period} row={r} version={r.version} disabled={disabled} />
                )}
              </details>
            );
          })}
        </div>
      </Panel>
    </div>
  );
}

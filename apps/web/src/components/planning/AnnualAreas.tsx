import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { duration } from "../../lib/duration";
import { Button } from "../ui";
import { QueryError } from "../ui/query-error";

type Week = {
  day: string;
  note: number | null;
  ideal: number | null;
  floor: number | null;
  complete: boolean;
  changedLater: boolean;
  focus: { id: number; seconds: number }[];
};
type Area = { id: number; title: string; weeks: Week[] };
type Data = { rows: Area[]; shared: number; unassigned: number };
const seconds = (week: Week) => week.focus.reduce((s, f) => s + f.seconds, 0);
const comparable = (w: Week) => w.complete && !!w.floor && w.focus.length > 0;
const below = (w: Week) => comparable(w) && seconds(w) < w.floor! * 60;
function summarize(area: Area) {
  const valid = area.weeks.filter(comparable);
  const low = valid.filter(below);
  const unknown = area.weeks.filter((w) => w.complete && !!w.floor && !w.focus.length);
  return {
    area,
    low,
    unknown,
    summary:
      (valid.length ? valid.length + " 个可比较周中，" + low.length + " 周记录时长低于保底" : "暂无可比较周") +
      (unknown.length ? " · " + unknown.length + " 周有保底但无专注记录" : ""),
  };
}
type Props = { year: string; disabled: boolean; append: (line: string) => void };
export function AnnualAreas({ year, disabled, append }: Props) {
  const [open, setOpen] = useState(false);
  const [filtered, filter] = useState(false);
  const query = useQuery({
    queryKey: ["notes", "annual-areas", year],
    queryFn: () => api.get<Data>("/reports/annual-areas?year=" + year),
    enabled: open,
    staleTime: 0,
  });
  const data = query.data;
  const visible =
    data?.rows
      .map(summarize)
      .filter((r) => !filtered || r.low.length >= 2)
      .sort((a, b) => b.low.length - a.low.length) ?? [];
  return (
    <details className="panel panel-body-pad my-3" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>年度领域投入 · 对照每周保底</summary>
      {open &&
        (query.isError ? (
          <QueryError retry={query.refetch} />
        ) : !data ? (
          <small>读取周计划与专注记录…</small>
        ) : (
          <div className="desk-stack min-w-0 mt-2">
            <small>
              按周一所属年份统计完整周。仅比较当周保存的正数保底和已记录专注。按当前领域关联归类，未记录不代表没有投入。
            </small>
            <small>
              跨领域共享 {duration(data.shared)} · 未归类 {duration(data.unassigned)}，均不计入单一领域。
            </small>
            <label>
              <input type="checkbox" checked={filtered} onChange={(e) => filter(e.target.checked)} />{" "}
              仅看至少两周记录低于保底的领域
            </label>
            {!visible.length && (
              <small>{filtered ? "没有符合筛选的领域" : "本年度暂无可归属的周计划或专注记录。"}</small>
            )}
            {visible.map(({ area, low, summary }) => (
              <details key={area.id} className="break-all py-1">
                <summary>
                  {area.title} #{area.id} · {summary}
                </summary>
                <div className="max-h-72 overflow-auto divide-y">
                  {area.weeks.map((w) => (
                    <details key={w.day} className="py-2">
                      <summary>
                        {w.day} 起 · {w.focus.length ? "专注 " + duration(seconds(w)) : "专注未记录"} ·{" "}
                        {w.floor !== null
                          ? "保底 " + duration(w.floor * 60)
                          : w.changedLater
                            ? "计划事后修改"
                            : w.note
                              ? "计划不可核对"
                              : "无周计划"}
                        {!w.complete ? " · 本周进行中" : below(w) ? " · 记录低于保底" : ""}
                      </summary>
                      <div className="desk-tools">
                        {w.note && (
                          <Link to={"/notes?note=" + w.note}>
                            原计划 #{w.note}
                            {w.ideal !== null ? " · 理想投入 " + duration(w.ideal * 60) : ""} ↗
                          </Link>
                        )}
                        {w.focus.map((f) => (
                          <Link key={f.id} to={"/notes?note=" + f.id}>
                            专注 #{f.id} · {duration(f.seconds)} ↗
                          </Link>
                        ))}
                      </div>
                    </details>
                  ))}
                </div>
                <Button
                  size="sm"
                  disabled={disabled || query.isFetching}
                  onClick={() =>
                    append(
                      year +
                        " · " +
                        area.title.replace(/[\r\n]+/g, " ") +
                        " #" +
                        area.id +
                        " ｜ " +
                        summary +
                        (low.length ? " ｜ 对应周一 " + low.map((w) => w.day.slice(5)).join("、") : "") +
                        "（按当前关联统计）",
                    )
                  }
                >
                  引用并写下感受
                </Button>
              </details>
            ))}
          </div>
        ))}
    </details>
  );
}

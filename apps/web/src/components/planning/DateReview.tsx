import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { Button } from "../ui";
import { QueryError } from "../ui/query-error";

type Row = {
  id: number;
  title: string;
  delays: number;
  moves: { from: string; to: string; at: string; reversed: boolean }[];
};
const day = (value: string) => (value === "-" ? "未排期" : value);
export function DateReview({
  period,
  append,
  disabled,
}: {
  period: string;
  append?: (line: string) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ["tasks", "date-changes", period],
    queryFn: () => api.get<Row[]>("/reports/date-changes?period=" + encodeURIComponent(period)),
    enabled: open,
    staleTime: 0,
  });
  return (
    <details className="panel panel-body-pad my-3" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer">任务延期 · 查看本周改期记录</summary>
      {open && (
        <div className="desk-stack mt-2 min-w-0">
          <small>
            从启用记录起，只统计未完成任务的截止日推迟。首次排期、取消排期、单纯逾期和周内成对调回均不计入。标题显示当前名称。
          </small>
          {query.isError ? (
            <QueryError retry={query.refetch} />
          ) : !query.data ? (
            <small>正在读取改期记录…</small>
          ) : !query.data.length ? (
            <p>本周没有可核对的延期。</p>
          ) : (
            <>
              <strong>
                {query.data.filter((t) => t.delays > 1).length} 项反复延期 · 共 {query.data.length} 项有延期记录
              </strong>
              <div className="max-h-80 overflow-auto">
                {query.data.map((t) => (
                  <details key={t.id} className="py-1 break-all">
                    <summary>
                      {t.delays} 次 · {t.title} #{t.id}
                    </summary>
                    <ol>
                      {t.moves.map((m, i) => (
                        <li key={i} className="py-1">
                          <time dateTime={m.at}>{new Date(m.at).toLocaleString()}</time> · {day(m.from)} →{" "}
                          {day(m.to)}
                          {m.reversed
                            ? " · 已调回"
                            : m.from === "-" || m.to === "-"
                              ? ""
                              : m.to > m.from
                                ? " · 延期"
                                : " · 提前"}
                        </li>
                      ))}
                    </ol>
                    <div className="desk-tools">
                      <Link to={"/tasks?focusTask=" + t.id}>查看任务 ↗</Link>
                      {append && (
                        <Button
                          size="sm"
                          disabled={disabled || query.isFetching}
                          onClick={() =>
                            append(
                              "任务 #" +
                                t.id +
                                " · " +
                                t.title.replace(/[\r\n]+/g, " ") +
                                " ｜ " +
                                period +
                                " 延期 " +
                                t.delays +
                                " 次",
                            )
                          }
                        >
                          引用到复盘
                        </Button>
                      )}
                    </div>
                  </details>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </details>
  );
}

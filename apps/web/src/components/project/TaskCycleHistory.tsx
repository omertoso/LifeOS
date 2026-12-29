import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import type { CycleSnapshot } from "../../lib/types";
import { QueryError } from "../ui/query-error";

type Record = {
  id: number; name: string; startDay: string; endDay: string;
  project: {id:number;name:string}; entry: CycleSnapshot;
  match?: "confirmed" | "legacy";
};
export function TaskCycleHistory({id}:{id:number}) {
  const [open,setOpen] = useState(false);
  const query = useQuery({
    queryKey:["tasks","cycle-history",id],enabled:open,
    queryFn:()=>api.get<Record[]>(`/tasks/${id}/cycle-history`),
  });
  const confirmed = query.data?.filter(record => record.match !== "legacy") ?? [];
  return <details className="plan-fold" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>迭代历史</summary>
    {open && (query.isError ? <QueryError retry={query.refetch}/> : !query.data ? <small>读取迭代历史…</small> :
      <div className="grid gap-2 max-h-56 overflow-auto">
        <small>{query.data.length ? `已确认参与 ${confirmed.length} 轮，结转至其他迭代 ${confirmed.filter(row=>row.entry.destination).length} 次` : "暂无可关联的结算记录。旧版快照可从项目复盘查看。"}</small>
        {query.data.map(row=><div key={row.id} className="break-words">
          <b>{row.name}</b> · {row.startDay} 至 {row.endDay}
          {row.match === "legacy" && <div>可能相关的旧版快照 · 未确认任务身份</div>}
          <div>{row.entry.doneAt ? "结算时已完成" : row.entry.destination
            ? "结转到 " + row.entry.destination.name : row.entry.destination === null ? "结算后回到待办池" : "未记录结转去向"}</div>
          {row.entry.reason && <p>{row.entry.reason}</p>}
          <Link to={`/projects/${row.project.id}?cycleHistory=${row.id}`}>打开迭代快照 ↗</Link>
        </div>)}
      </div>)}
  </details>;
}

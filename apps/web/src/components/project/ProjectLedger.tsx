import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { money } from "../../lib/format";
import type { LedgerEntry } from "../../lib/types";
import { Button, Panel, Row } from "../ui";
import { QueryError } from "../ui/query-error";

type LedgerPage = {items:LedgerEntry[];total:number;page:number;pageSize:number;incomeCents:number;expenseCents:number};

export function ProjectLedger({projectId}:{projectId:number}) {
  const [page,setPage]=useState(1);
  const entries=useQuery({
    queryKey:["project-detail",projectId,"ledger",page],
    queryFn:()=>api.get<LedgerPage>(`/projects/${projectId}/ledger?page=${page}`),
  });
  if(entries.isError)return <QueryError message="项目收支读取失败" retry={entries.refetch}/>;
  const data=entries.data;
  if(!data)return <p role="status">读取项目收支…</p>;
  if(!data.total)return null;
  const last=Math.max(1,Math.ceil(data.total/data.pageSize));
  return <Panel title="项目收支" className="mt-3"
    count={`${data.total} 笔 · 收入 ${money(data.incomeCents)} · 支出 ${money(data.expenseCents)}`}>
    {data.items.map(entry=><Row key={entry.id} title={entry.category}
      sub={entry.spentOn+(entry.memo?` · ${entry.memo}`:"")}
      right={<span className="mono">{entry.kind==="income"?"+":"-"}{money(Math.abs(entry.cents))}</span>}/>)}
    {last>1&&<nav aria-label="项目收支分页" className="desk-tools px-3 py-2">
      <Button size="sm" disabled={data.page===1} onClick={()=>setPage(data.page-1)}>上一页</Button>
      <span role="status">第 {data.page} / {last} 页</span>
      <Button size="sm" disabled={data.page===last} onClick={()=>setPage(data.page+1)}>下一页</Button>
    </nav>}
  </Panel>;
}

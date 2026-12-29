import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { TextInput } from "@/components/ui/fields";
import { WorkspaceDialog } from "@/components/ui/overlays";
import { api } from "../../lib/api";
import type { Goal, GoalProgress } from "../../lib/types";
import { Button, Loading } from "../ui";
import { QueryError } from "../ui/query-error";

type ProgressPage = { items: GoalProgress[]; total: number; page: number; size: number; net: number };
const signed = (value: number) => value > 0 ? "+" + value : String(value);

export function GoalProgressHistory({ goal, close }: { goal: Goal; close: () => void }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const valid = !from || !to || from <= to;
  const params = new URLSearchParams({ page: String(page), from, to });
  const result = useQuery({
    queryKey: ["goals", goal.id, "progress", page, from, to],
    queryFn: () => api.get<ProgressPage>(`/goals/${goal.id}/progress?${params}`),
    enabled: valid,
  });
  const records = result.data;
  return <WorkspaceDialog open title={`推进记录 · ${goal.title}`} onCancel={close} footer={null}>
    <div className="desk-tools">
      <label>开始日期<TextInput type="date" value={from} max={to || undefined} onChange={event => {
        setFrom(event.target.value);
        setPage(1);
      }} /></label>
      <label>结束日期<TextInput type="date" value={to} min={from || undefined} onChange={event => {
        setTo(event.target.value);
        setPage(1);
      }} /></label>
    </div>
    {!valid ? <p role="alert">结束日期必须在开始日期之后或当天。</p> :
      result.isError ? <QueryError retry={result.refetch} /> : !records ? <Loading /> : <>
        <p>净变化 {signed(records.net)} {goal.unit} · {records.total} 条</p>
        <ul className="max-h-64 overflow-auto">
          {records.items.map(entry => <li key={entry.id}>
            {new Date(entry.createdAt).toLocaleString("zh-CN")} · {signed(entry.delta)} → {entry.valueAfter} {goal.unit}
          </li>)}
        </ul>
        {records.total === 0 && <p>这个时段没有推进记录。</p>}
        {records.total > records.size && <div className="desk-tools">
          <Button size="sm" disabled={records.page === 1} onClick={() => setPage(records.page - 1)}>上一页</Button>
          <span>第 {records.page} 页</span>
          <Button size="sm" disabled={records.page * records.size >= records.total} onClick={() => setPage(records.page + 1)}>下一页</Button>
        </div>}
      </>}
  </WorkspaceDialog>;
}

import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { Button } from "../ui";
import { ConfirmAction } from "../ui/overlays";
import { Textarea } from "../ui/fields";
import { QueryError } from "../ui/query-error";
import { storeDecision, useDecisions, type Draft } from "./decisionDrafts";
import type { DecisionRecord } from "./WeekDecision";

type Page = { items: DecisionRecord[]; next: number | null };
function DraftRow({ entry, draft }: { entry: string; draft: Draft }) {
  const label = (typeof draft.name === "string" && draft.name) || "项目 #" + draft.project;
  const text = [draft.monday + " · " + label + " · " + draft.choice, draft.reason].join("\n");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("已复制日期、项目和取舍理由");
    } catch {
      toast.error("无法访问剪贴板，请选择原文手动复制");
    }
  }
  return (
    <details className="break-all">
      <summary>
        {draft.monday} · {label} · {draft.choice}
      </summary>
      <div className="grid gap-2 py-2">
        <Textarea
          readOnly
          rows={3}
          aria-label={"草稿原文 " + label}
          value={text}
          onFocus={(e) => e.currentTarget.select()}
        />
        <div className="desk-tools">
          <Button size="sm" onClick={copy}>
            复制草稿
          </Button>
          <ConfirmAction
            title={"丢弃「" + label + "」的取舍草稿？"}
            description="仅清除这份草稿，已保存的决定不受影响。"
            okText="丢弃"
            okButtonProps={{ danger: true }}
            onConfirm={() => storeDecision(entry)}
          >
            <Button size="sm">丢弃草稿</Button>
          </ConfirmAction>
        </div>
      </div>
    </details>
  );
}
export function DecisionArchive() {
  const [open, setOpen] = useState(false);
  const drafts = useDecisions();
  const history = useInfiniteQuery({
    queryKey: ["notes", "week-decision-history"],
    queryFn: ({ pageParam }) =>
      api.get<Page>("/workbench/week-decisions" + (pageParam ? "?before=" + pageParam : "")),
    initialPageParam: 0,
    getNextPageParam: (page) => page.next ?? undefined,
    enabled: open,
    staleTime: 0,
  });
  const rows = history.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <details className="plan-fold" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>历次项目取舍{drafts.size > 0 && " · " + drafts.size + " 份未提交草稿"}</summary>
      <div className="grid gap-3 min-w-0">
        {!!drafts.size && (
          <>
            <small>草稿仅在当前标签页保留。关闭前请复制需要的内容，往期草稿不会自动提交到本周。</small>
            {[...drafts]
              .sort(([a], [b]) => b.localeCompare(a))
              .map(([key, draft]) => (
                <DraftRow key={key} entry={key} draft={draft} />
              ))}
          </>
        )}
        <strong>已保存的决定</strong>
        {history.isError ? (
          <QueryError retry={history.refetch} />
        ) : history.isLoading ? (
          <small>正在读取记录…</small>
        ) : (
          !rows.length && <small>还没有保存过项目取舍。</small>
        )}
        {rows.map((row) => (
          <div key={row.id} className="desk-tools break-all">
            <Link to={"/notes?note=" + row.id}>{row.title} ↗</Link>
            <small>{new Date(row.createdAt).toLocaleString()}</small>
            {row.project && <Link to={"/projects/" + row.project}>查看项目 →</Link>}
          </div>
        ))}
        {history.hasNextPage && (
          <Button size="sm" disabled={history.isFetching} onClick={() => void history.fetchNextPage()}>
            更早的决定
          </Button>
        )}
      </div>
    </details>
  );
}

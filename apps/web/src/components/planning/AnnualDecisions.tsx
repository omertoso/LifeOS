import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { useWritingDraft } from "../../hooks/useWritingDraft";
import { Button } from "../ui";
import { Textarea, TextInput } from "../ui/fields";
import { downloadMarkdown } from "../../lib/markdown";
import { QueryError } from "../ui/query-error";

type Decision = { id: number; title: string; day: string; category: string; period: string | null };
type ExportContent = { entries: (Decision & { body?: string })[]; reflection: string | null };
function literal(body: string) {
  const size = (body.match(/\x60+/g) ?? []).reduce((n, run) => Math.max(n, run.length + 1), 3);
  const fence = "\x60".repeat(size);
  return [fence + "text", body, fence].join("\n");
}
type Props = { year: string; text: string; disabled: boolean; append: (value: string) => void };
function citation(row: Decision) {
  const title = row.title.replace(/[\r\n]+/g, " ").replace(/[\\[\]*_`<>]/g, "\\$&");
  return (
    "- " +
    row.day +
    " · " +
    row.category +
    (row.period ? "（" + row.period + "）" : "") +
    " · " +
    title +
    " [决策 #" +
    row.id +
    "]"
  );
}
export function AnnualDecisions({ year, text, disabled, append }: Props) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [related, setRelated] = useState(false);
  const store = useWritingDraft<number[]>("annual-decisions");
  const [ids, setIds] = useState<number[]>(() => store.read(year) ?? []);
  const [bodies, setBodies] = useState(false);
  const [reflection, setReflection] = useState(false);
  const [preview, setPreview] = useState<{ key: string; markdown: string }>();
  const exportRequest = { year, ids, bodies, reflection };
  const exportKey = JSON.stringify(exportRequest);
  const prepare = useMutation({
    mutationFn: (request: typeof exportRequest) => api.post<ExportContent>("/reports/annual-export", request),
    onSuccess: (data, request) => {
      const sections = data.entries.map(row =>
        [citation(row), row.body === undefined ? "" : literal(row.body)].filter(Boolean).join("\n\n")
      );
      if (data.reflection !== null) sections.push("## 已保存的年度复盘\n\n" + literal(data.reflection));
      setPreview({ key: JSON.stringify(request), markdown: ["# " + year + " 年度成果", ...sections].join("\n\n") + "\n" });
    },
  });
  const readyPreview = preview?.key === exportKey ? preview : undefined;
  const query = useQuery({
    queryKey: ["notes", "annual-decisions", year],
    queryFn: () => api.get<Decision[]>("/reports/annual-decisions?year=" + year),
    enabled: open,
    staleTime: 0,
  });
  const rows = query.data ?? [];
  const categories = [...new Set(rows.map((r) => r.category))];
  const selected = new Set(ids);
  const missing = ids.filter((id) => !rows.some((r) => id === r.id));
  const chosen = rows.filter((r) => selected.has(r.id));
  const shown = rows.filter(
    (r) =>
      (related ? r.period?.startsWith(year + "-") : r.day.startsWith(year + "-")) &&
      (!category || r.category === category) &&
      [r.title, r.period, r.day, r.id].join(" ").toLowerCase().includes(search.trim().toLowerCase()),
  );
  const added = chosen.filter((r) => !text.includes("[决策 #" + r.id + "]"));
  const next = text + (text && !text.endsWith("\n") ? "\n" : "") + added.map(citation).join("\n") + "\n";
  function update(list: number[]) {
    setIds(list);
    store.write(year, list.length ? list : undefined);
  }
  function checkbox(row: Decision) {
    return (
      <label className="flex items-start gap-2 min-w-0 break-all">
        <input
          type="checkbox"
          checked={selected.has(row.id)}
          onChange={(e) => update(e.target.checked ? [...ids, row.id] : ids.filter((id) => id !== row.id))}
        />
        <span>
          {row.title} #{row.id}
        </span>
      </label>
    );
  }
  return (
    <details className="panel panel-body-pad my-3" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer">年度决策与转折点{ids.length ? " · 已选 " + ids.length : ""}</summary>
      {open &&
        (query.isError ? (
          <QueryError retry={query.refetch} />
        ) : !query.data ? (
          <small>读取年度记录…</small>
        ) : (
          <div className="desk-stack min-w-0 mt-2">
            <div className="desk-tools">
              <Button size="sm" aria-pressed={!related} onClick={() => setRelated(false)}>
                本年记录
              </Button>
              <Button size="sm" aria-pressed={related} onClick={() => setRelated(true)}>
                归属本年
              </Button>
              <select aria-label="决策类别" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">全部类别</option>
                {categories.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
            <small>
              {related
                ? "按所属周期筛选，包含跨年补记。验证结论归入试验发起周，无所属周期的记录仅按记录日期查看。"
                : "按实际记录日期排列。勾选你认为重要的变化，再写下它对你的影响。"}
            </small>
            <TextInput
              aria-label="查找年度决策"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="标题、编号、日期或周期"
            />
            <div className="max-h-80 overflow-auto divide-y">
              {!shown.length && <small>没有符合条件的记录。</small>}
              {shown.map((r) => (
                <div key={r.id} className="py-2">
                  <div className="desk-tools card-meta">
                    <time dateTime={r.day}>{r.day}</time>
                    <span>{r.category}</span>
                    {r.period && <span>所属 · {r.period}</span>}
                    <Link to={"/notes?note=" + r.id}>查看原文 ↗</Link>
                  </div>
                  {checkbox(r)}
                </div>
              ))}
            </div>
            {ids.length > 0 && (
              <>
                <details>
                  <summary>核对全部选择 · {ids.length} 项（含筛选外）</summary>
                  {chosen.map((r) => (
                    <div key={r.id}>{checkbox(r)}</div>
                  ))}
                </details>
                {!!missing.length && (
                  <div role="alert">
                    部分记录已不可用，未自动移除。
                    <Button size="sm" onClick={() => update(chosen.map((r) => r.id))}>
                      移除失效选择
                    </Button>
                  </div>
                )}
                {next.length > 20000 && <small role="alert">超过复盘字数限制，请减少选择。</small>}
                <div className="desk-tools">
                  <Button
                    size="sm"
                    disabled={
                      disabled || query.isFetching || !!missing.length || !added.length || next.length > 20000
                    }
                    onClick={() => {
                      append(next);
                      update([]);
                    }}
                  >
                    {added.length ? "引用 " + added.length + " 条到年度复盘" : "所选记录已引用"}
                  </Button>
                  {store.status(year, () => setIds([]))}
                </div>
                <small>仅将日期、类别、周期、标题和编号加入草稿，不复制正文。</small>
              </>
            )}
            <details className="plan-fold">
              <summary>导出所选年度成果</summary>
              <div className="desk-stack min-w-0">
                <small>当前选择 {ids.length} 条，默认仅导出标题、日期、类别和编号。下载前可在预览中删掉私人细节。</small>
                <label><input type="checkbox" checked={bodies} onChange={e => {setPreview(undefined); setBodies(e.target.checked)}}/> 包含所选记录正文</label>
                <label><input type="checkbox" checked={reflection} onChange={e => {setPreview(undefined); setReflection(e.target.checked)}}/> 包含已保存的年度复盘正文</label>
                <Button size="sm" disabled={prepare.isPending || !!missing.length || ids.length > 30 || (!ids.length && !reflection)}
                  onClick={() => { setPreview(undefined); prepare.mutate(exportRequest); }}>
                  {prepare.isPending ? "生成预览中…" : "预览 Markdown"}
                </Button>
                {ids.length > 30 && <small role="alert">每次可导出最多 30 条记录。</small>}
                {prepare.isError && <small role="alert">{prepare.error.message}</small>}
                {readyPreview && <>
                  <Textarea aria-label="实际导出的 Markdown" rows={10} value={readyPreview.markdown}
                    onChange={e => setPreview({ ...readyPreview, markdown: e.target.value })}/>
                  <Button size="sm" disabled={!readyPreview.markdown.trim()} onClick={() =>
                    downloadMarkdown(year + " 年度成果", readyPreview.markdown)}>下载 .md</Button>
                </>}
              </div>
            </details>
          </div>
        ))}
    </details>
  );
}

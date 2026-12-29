import { QueryError } from "../components/ui/query-error";
import { useFeedback, ConfirmAction } from "@/components/ui/overlays";
import { DateField, TextInput, Textarea } from "@/components/ui/fields";
import { saveShortcut, useWritingDraft } from "../hooks/useWritingDraft";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LucideTrash2 } from "lucide-react";
import { MOODS, MOOD_EMOJI, MOOD_LABEL, type Mood } from "@lifeos/shared";
import dayjs from "dayjs";
import { api } from "../lib/api";
import { prettyDay } from "../lib/format";
import type { DiaryEntry } from "../lib/types";
import { Button, EmptyState, Loading, Panel } from "../components/ui";
import { useStagger } from "../components/motion/Reveal";
import { PageHead } from "../components/layout/PageHead";

interface DraftState {
  id: number | null;
  day: dayjs.Dayjs;
  mood: Mood | undefined;
  heading: string;
  body: string;
}

const EMPTY_DRAFT = (): DraftState => ({ id: null, day: dayjs(), mood: undefined, heading: "", body: "" });

export function DiaryPage() {
  const { message } = useFeedback();
  const qc = useQueryClient();
  const [monthFilter, setMonthFilter] = useState<string>("all");
  const [page,setPage]=useState(1);
  const lastOpened=useRef<DiaryEntry>();
  const cache = useWritingDraft<Omit<DraftState, "day"> & {day:string}>("diary");
  function restore(key: string) {
    const stored = cache.read(key);
    return stored ? {...stored, day:dayjs(stored.day)} : undefined;
  }
  const [draft, setDraft] = useState<DraftState>(() => restore("new") ?? EMPTY_DRAFT());
  const [dirty, setDirty] = useState(() => !!cache.read("new"));
  const draftKey = String(draft.id ?? "new");
  const list = useStagger<HTMLDivElement>();

  const entries = useQuery({ queryKey: ["diary",monthFilter,page],
    queryFn: () => api.get<{items:DiaryEntry[];total:number;page:number;pageSize:number}>(
      `/diary?page=${page}${monthFilter==="all"?"":"&month="+monthFilter}`) });
  const monthList=useQuery({queryKey:["diary","months"],queryFn:()=>api.get<string[]>("/diary/months")});

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["diary"] });
    void qc.invalidateQueries({ queryKey: ["overview"] });
  };

  const saveEntry = useMutation({
    mutationFn: (d: DraftState) => {
      const body = {
        day: d.day.format("YYYY-MM-DD"),
        mood: d.mood ?? undefined,
        heading: d.heading || undefined,
        body: d.body,
      };
      return d.id ? api.put<DiaryEntry>(`/diary/${d.id}`, body) : api.post<DiaryEntry>("/diary", body);
    },
    onSuccess: (saved, d) => {
      invalidate();
      cache.write(String(d.id ?? "new"));
      if (draft.id !== d.id) return;
      lastOpened.current=saved;
      setDirty(false);
      setDraft({ id: saved.id, day: dayjs(saved.day), mood: saved.mood ?? undefined, heading: saved.heading ?? "", body: saved.body });
      void message.success(d.id ? "已保存" : "已写下一篇");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const removeEntry = useMutation({
    mutationFn: (id: number) => api.del(`/diary/${id}`),
    onSuccess: (_data, id) => {
      invalidate();
      cache.write(String(id));
      if (draft.id === id) { setDraft(EMPTY_DRAFT()); setDirty(false); }
      void message.success("已删除");
    },
  });

  const loadEntry = (e: DiaryEntry) => {
    lastOpened.current=e;
    const stored = restore(String(e.id));
    if (stored) { setDraft(stored); setDirty(true); return; }
    setDraft({ id: e.id, day: dayjs(e.day), mood: e.mood ?? undefined, heading: e.heading ?? "", body: e.body });
    setDirty(false);
  };

  const patchDraft = (patch: Partial<DraftState>) => {
    if (saveEntry.isPending) return;
    const updated = {...draft, ...patch};
    setDraft(updated);
    cache.write(draftKey, {...updated, day:updated.day.format("YYYY-MM-DD")});
    setDirty(true);
  };

  useEffect(() => {
    if (entries.data?.items.length && !dirty && draft.id === null && !draft.body) {
      loadEntry(entries.data.items[0]!);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries.isLoading, entries.data]);

  const visible = entries.data?.items ?? [];
  const months = monthList.data ?? [];
  const lastPage=entries.data?Math.max(1,Math.ceil(entries.data.total/entries.data.pageSize)):1;

  return (
    <div>
      <PageHead
        title="日记"
        actions={
          <Button
            variant="primary"
            onClick={() => {
              const stored = restore("new");
              setDraft(stored ?? EMPTY_DRAFT());
              setDirty(!!stored);
              document.getElementById("diary-title")?.focus();
            }}
          >
            {cache.read("new") ? "继续草稿" : "写一篇"}
          </Button>
        }
      />

      <div className="cols cols--detail">
        {/* 左：列表 */}
        <Panel no="01" title="日记" count={entries.data?`${entries.data.total} 篇`:undefined}>
          <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)" }}>
            <div className="seg-ctl" style={{ flexWrap: "wrap" }}>
              <button type="button" className={monthFilter === "all" ? "on" : undefined} onClick={() => {setMonthFilter("all");setPage(1)}}>
                全部
              </button>
              {months.map((m) => (
                <button key={m} type="button" className={monthFilter === m ? "on" : undefined} onClick={() => {setMonthFilter(m);setPage(1)}}>
                  {m}
                </button>
              ))}
            </div>
          </div>
          {monthList.isError&&<QueryError message="月份列表读取失败" retry={monthList.refetch}/>}
          {entries.isError && !entries.data ? <QueryError retry={() => entries.refetch()} /> : entries.isLoading ? (
            <Loading label="LOADING" />
          ) : visible.length === 0 ? (
            <EmptyState code="NO ENTRIES">还没有日记</EmptyState>
          ) : (
            <div ref={list.ref} className={list.className} style={{ maxHeight: "calc(100vh - 300px)", overflowY: "auto" }}>
              {visible.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => loadEntry(e)}
                  style={{
                    display: "block",
                    width: "100%",
                    textAlign: "left",
                    padding: "11px 14px",
                    border: 0,
                    borderBottom: "1px solid var(--line)",
                    borderLeft: draft.id === e.id ? "var(--strong) solid var(--yellow)" : "var(--strong) solid transparent",
                    background: draft.id === e.id ? "var(--yellow-bg)" : "transparent",
                    cursor: "pointer",
                    fontFamily: "inherit",
                    color: "inherit",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: "var(--fs-md)" }}>
                    <span>{e.mood ? MOOD_EMOJI[e.mood as Mood] : "📝"}</span>
                    <span className="row-title" style={{ fontWeight: 500 }}>
                      {e.heading || "无题"}
                    </span>
                    <span className="mono" style={{ marginLeft: "auto", fontSize: "var(--fs-xs)", color: "var(--text-3)", flexShrink: 0 }}>
                      {prettyDay(e.day)}
                    </span>
                  </div>
                  <div className="row-sub" style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", whiteSpace: "normal" }}>
                    {e.body}
                  </div>
                </button>
              ))}
            </div>
          )}
          {entries.data&&lastPage>1&&<nav aria-label="日记分页" className="desk-tools px-3 py-2">
            <Button size="sm" disabled={entries.data.page===1} onClick={()=>setPage(entries.data!.page-1)}>上一页</Button>
            <span role="status">第 {entries.data.page} / {lastPage} 页</span>
            <Button size="sm" disabled={entries.data.page===lastPage} onClick={()=>setPage(entries.data!.page+1)}>下一页</Button>
          </nav>}
        </Panel>

        {/* 右：写作台 */}
        <section className="panel" onKeyDown={e => saveShortcut(e, () => {
          if (dirty && draft.body.trim() && !saveEntry.isPending) saveEntry.mutate(draft);
        })} style={{ display: "flex", flexDirection: "column", minHeight: "60vh" }}>
          <div className="panel-head">
            <span className="panel-no">02</span>
            <h2 className="panel-title">{draft.id ? "编辑" : "新日记"}</h2>
            <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              {cache.status(draftKey, () => {
                const entry = visible.find(e => e.id === draft.id) ??
                  (lastOpened.current?.id===draft.id?lastOpened.current:undefined);
                if (entry) loadEntry(entry);
                else { setDraft(EMPTY_DRAFT()); setDirty(false); }
              })}
              <DateField value={draft.day} allowClear={false} onChange={(d) => d && patchDraft({ day: d })} style={{ width: 140 }} />
              {draft.id && (
                <ConfirmAction
                  title="删除这篇日记？"
                  okText="删除"
                  cancelText="取消"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => draft.id && removeEntry.mutate(draft.id)}
                >
                  <Button variant="icon" ariaLabel="删除" className="is-danger" icon={<LucideTrash2 />} />
                </ConfirmAction>
              )}
              <Button
                variant="primary"
                disabled={(!dirty && draft.id !== null) || saveEntry.isPending}
                onClick={() => {
                  if (!draft.body.trim()) {
                    void message.warning("正文还空着呢");
                    return;
                  }
                  saveEntry.mutate(draft);
                }}
              >
                保存
              </Button>
            </div>
          </div>

          <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)" }}>
            <div className="seg-ctl" style={{ flexWrap: "wrap" }}>
              <button type="button" className={!draft.mood ? "on" : undefined} onClick={() => patchDraft({ mood: undefined })}>
                无
              </button>
              {MOODS.map((m) => (
                <button key={m} type="button" className={draft.mood === m ? "on" : undefined} onClick={() => patchDraft({ mood: m })}>
                  {MOOD_EMOJI[m]} {MOOD_LABEL[m]}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", flex: 1, padding: "14px 16px" }}>
            <TextInput
              className="input input--borderless"
              id="diary-title" placeholder="标题（可留空）"
              value={draft.heading}
              onChange={(e) => patchDraft({ heading: e.target.value })}
              style={{ fontSize: "var(--fs-xl)", fontWeight: 500 }}
              maxLength={120}
            />
            <Textarea
              className="textarea input--borderless"
              placeholder="今天过得怎么样？把值得留住的部分写下来……"
              value={draft.body}
              onChange={(e) => patchDraft({ body: e.target.value })}
              style={{ flex: 1, minHeight: 300, marginTop: 8, lineHeight: 1.8, fontSize: "var(--fs-md)" }}
              maxLength={20000}
            />
            <div className="mono" style={{ marginTop: 10, textAlign: "right", fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
              {draft.body.length} 字 {dirty ? "· 未保存" : draft.id ? "· 已保存" : "· 新日记"}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

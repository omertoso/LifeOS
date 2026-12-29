import { AnnualAreas } from "../components/planning/AnnualAreas";
import { AnnualDecisions } from "../components/planning/AnnualDecisions";
import { DateReview } from "../components/planning/DateReview";
import { DueTrials } from "../components/planning/DueTrials";
import { LearningReview } from "../components/LearningReview";
import { growthSections, type ReportSection } from "@lifeos/shared";
import { ReportPreview } from "../components/planning/ReportPreview";
import {ReviewActions} from "../components/planning/ReviewActions";
import {ReviewTimeline} from "../components/ReviewTimeline";
import { Textarea } from "@/components/ui/fields";
import { QueryError } from "../components/ui/query-error";
import { useFeedback } from "@/components/ui/overlays";
import { saveShortcut, useWritingDraft } from "../hooks/useWritingDraft";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { LucideChevronLeft, LucideChevronRight } from "lucide-react";
import { api } from "../lib/api";
import type { WeeklyReport } from "../lib/types";
import { Button, Chip, EmptyState, Fields, Field, Kpi, Loading, Panel, Row } from "../components/ui";
import { useStagger } from "../components/motion/Reveal";
import { PageHead } from "../components/layout/PageHead";

function yuan(n: number): string {
  return `¥${n.toFixed(2)}`;
}

/** 周期键偏移：weekly "2026-W48" ±n 周；monthly "2026-11" ±n 月 */
function shiftPeriod(kind: WeeklyReport["kind"], key: string, delta: number): string {
  if(kind==="yearly")return String(Number(key)+delta)
  if(kind==="quarterly"){
    const index=Number(key.slice(0,4))*4+Number(key.slice(-1))-1+delta
    return Math.floor(index/4)+"-Q"+(1+index%4)
  }
  if (kind === "monthly") {
    const [y, m] = key.split("-").map(Number) as [number, number];
    const d = new Date(y, m - 1 + delta, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  }
  const [yStr, wStr] = key.split("-W");
  const jan4 = new Date(`${yStr}-01-04T00:00:00`);
  const monday = new Date(jan4);
  monday.setDate(jan4.getDate() - ((jan4.getDay() + 6) % 7) + 3);
  monday.setDate(monday.getDate() + (Number(wStr) - 1 + delta) * 7 - 3);
  const target = new Date(monday);
  const dayNr = (monday.getDay() + 6) % 7;
  target.setDate(monday.getDate() - dayNr + 3);
  const firstThursday = new Date(target.getFullYear(), 0, 4);
  const week = 1 + Math.round((target.valueOf() - firstThursday.valueOf()) / (7 * 86400_000));
  return `${target.getFullYear()}-W${String(week).padStart(2, "0")}`;
}

export function ReportsPage() {
  const { message } = useFeedback();
  const qc = useQueryClient();
  const [kind, setKind] = useState<WeeklyReport["kind"]>("weekly");
  const [period, setPeriod] = useState<string | undefined>();
  const cache = useWritingDraft<string | {value:string;version:string|null}>("reports");
  const alerts = useStagger<HTMLDivElement>();

  const report = useQuery({
    queryKey: ["reports", kind, period],
    queryFn: () => api.get<WeeklyReport>(`/reports?kind=${kind}${period ? `&period=${period}` : ""}`),
  });

  const key = kind + "." + report.data?.periodKey;
  const [choices, setChoices] = useState<Record<string, ReportSection[]>>({});
  const sections = choices[key] ?? growthSections;
  const savedText = report.data?.reflection?.content ?? "";
  const stored = cache.read(key);
  const draft = typeof stored==="string"?stored:stored?.value??savedText;
  const version=report.data?.reflection?.updatedAt??null;
  const base=typeof stored==="object"?stored.version:version;
  const [fallback, setFallback] = useState<Record<string,string>>({});
  const text = fallback[key] ?? draft;

  const saveReflection = useMutation({
    mutationFn: (draft: string) =>
      api.post<{kind:string;noteId:number;periodKey:string}>(draft.trim() ? "/reports/reflection" : "/reports/archive", {
        periodKey: report.data?.periodKey,
        kind,
        content: draft,
        sections,
        expectedUpdatedAt:base,
      }),
    onSuccess: async (result) => {
      const savedKey = result.kind + "." + result.periodKey;
      await qc.invalidateQueries({queryKey:["reports"]});
      cache.write(savedKey);
      setFallback(prev => { const next = {...prev}; delete next[savedKey]; return next; });
      void qc.invalidateQueries({queryKey:["entity-links"]});
      void qc.invalidateQueries({queryKey:["notes"]});
      void qc.invalidateQueries({queryKey:["note-tags"]});
      void message.success("已同步到笔记 · 成长复盘");
    },
    onError: (e: Error) => {void message.error(e.message);void report.refetch()},
  });

  const r = report.data;
  const dirty = r != null && text !== savedText;
  const isCurrent = !r || r.periodKey >= r.currentPeriod;
  const write=(value:string)=>{
    if(value.length>20000){void message.error("复盘最多 20000 字");return}
    setFallback(prev=>({...prev,[key]:value}));
    cache.write(key,value===savedText?undefined:{value,version:base});
  };

  return (
    <div>
      <PageHead
        title="周期复盘"
        actions={
          <>
            <div className="seg-ctl" style={{ alignItems: "center" }}>
              <button type="button" onClick={() => r && setPeriod(shiftPeriod(kind, r.periodKey, -1))} aria-label="上一周期">
                <LucideChevronLeft style={{ fontSize: 11 }} />
              </button>
              <span className="mono" style={{ padding: "6px 10px", fontSize: "var(--fs-base)", color: "var(--text)" }}>
                {r?.periodKey ?? "—"}
              </span>
              <button
                type="button"
                onClick={() => r && setPeriod(shiftPeriod(kind, r.periodKey, 1))}
                disabled={isCurrent}
                aria-label="下一周期"
                style={{ opacity: isCurrent ? 0.4 : 1 }}
              >
                <LucideChevronRight style={{ fontSize: 11 }} />
              </button>
            </div>
            <div className="seg-ctl">
              <button
                type="button"
                className={kind === "weekly" ? "on" : undefined}
                onClick={() => {
                  setKind("weekly");
                  setPeriod(undefined);
                }}
              >
                周
              </button>
              <button
                type="button"
                className={kind === "monthly" ? "on" : undefined}
                onClick={() => {
                  setKind("monthly");
                  setPeriod(undefined);
                }}
              >
                月
              </button>
              {(["quarterly","yearly"] as const).map(k=><button type="button" key={k} className={kind===k?"on":undefined} onClick={()=>{setKind(k);setPeriod(undefined)}}>{k==="quarterly"?"季":"年"}</button>)}
            </div>
          </>
        }
      />

      {report.isError && !report.data ? <QueryError retry={() => report.refetch()} /> : report.isLoading || !r ? (
        <Loading label="LOADING REPORT" />
      ) : (
        <>
          <div className="mono" style={{ marginTop: 12, fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
            {r.bounds.start} — {r.bounds.end}
          </div>

          <section className="kpi-grid">
            <Kpi no="01" label="任务完成" value={r.tasks.done} delay={0} foot={<div>新建 {r.tasks.created} 项
              {r.tasks.backlog ? <details>
                <summary className="cursor-pointer">逾期 · {isCurrent ? "当前" : "期末"}未清 {r.tasks.backlog.closing}</summary>
                期初积压 {r.tasks.backlog.opening} · 期内新增 {r.tasks.backlog.added}
                <br/>按现有截止日回算，改期、重开或删除会影响历史数字。
              </details> : <> · 逾期 {r.tasks.overdue}</>}
            </div>} />
            <Kpi
              no="02"
              label="习惯打卡"
              value={r.habits.checkCount}
              delay={55}
              foot={<span>{r.habits.items.length ? r.habits.items.map((h) => h.archived ? `${h.emoji}${h.name}（已归档）${h.weekCount}` : `${h.emoji}${h.weekCount}`).join(" · ") : "还没有习惯"}</span>}
            />
            <Kpi
              no="03"
              label={({weekly:"本周",monthly:"本月",quarterly:"本季",yearly:"本年"})[kind]+"支出"}
              value={yuan(r.ledger.expenseYuan).replace("¥", "")}
              unit="元"
              delay={110}
              foot={<span>结余 {yuan(r.ledger.balanceYuan)}</span>}
            />
            <Kpi no="04" label="新增笔记" value={r.notes.created} delay={165} foot={<span>知识积累</span>} />
          </section>

          <div className="cols cols--equal">
            <Panel no="05" title="健康" count={`记录 ${r.health.loggedDays} 天`}>
              {r.health.loggedDays === 0 ? (
                <EmptyState code="NO HEALTH LOG">本期还没有健康记录</EmptyState>
              ) : (
                <Fields>
                  <Field label="运动" value={`${r.health.exerciseMinutes}`} />
                  <Field label="平均睡眠" value={r.health.avgSleepMinutes != null ? `${(r.health.avgSleepMinutes / 60).toFixed(1)} h` : "—"} />
                  <Field
                    label="体重变化"
                    value={
                      r.health.weightStartKg != null && r.health.weightEndKg != null
                        ? `${r.health.weightEndKg - r.health.weightStartKg >= 0 ? "+" : ""}${(r.health.weightEndKg - r.health.weightStartKg).toFixed(1)}`
                        : "—"
                    }
                    tone={
                      r.health.weightStartKg != null && r.health.weightEndKg != null && r.health.weightEndKg < r.health.weightStartKg
                        ? "green"
                        : "default"
                    }
                  />
                </Fields>
              )}
            </Panel>

            <Panel no="06" title="监控 · 买入信号" count={`${r.monitors.buyAlerts.length} 条`}>
              {r.monitors.buyAlerts.length === 0 ? (
                <EmptyState code="NO SIGNAL">本期没有触发买入条件的监控项</EmptyState>
              ) : (
                <div ref={alerts.ref} className={alerts.className}>
                  {r.monitors.buyAlerts.map((a) => (
                    <Row
                      key={a.id}
                      title={a.name}
                      sub={a.reason}
                      right={
                        <span className="row-fields">
                          <span className="mono">
                            {a.value ?? "—"} {a.unit ?? ""}
                          </span>
                          <Chip tone="orange">买入</Chip>
                        </span>
                      }
                      tone="orange"
                    />
                  ))}
                </div>
              )}
            </Panel>
          </div>

          {r.kind==="yearly" && <AnnualAreas key={"areas-"+key} year={r.periodKey}
            disabled={saveReflection.isPending||base!==version} append={line=>{
              if(text.split("\n").includes(line)){void message.info("已引用此记录");return}
              const next=text+(text&&!text.endsWith("\n")?"\n":"")+line+"\n";
              write(next);
              requestAnimationFrame(()=>{
                const field=document.getElementById("reflection-body");
                if(field instanceof HTMLTextAreaElement&&field.value===next){
                  field.focus();field.setSelectionRange(next.length,next.length);
                }
              });
            }}/>}
          {r.kind==="yearly" && <AnnualDecisions key={key} year={r.periodKey} text={text}
            disabled={saveReflection.isPending||base!==version} append={next=>{
              write(next);
              requestAnimationFrame(()=>{
                const field=document.getElementById("reflection-body");
                if(field instanceof HTMLTextAreaElement&&field.value===next){
                  field.focus();field.setSelectionRange(next.length,next.length);
                }
              });
            }}/>}
          {r.kind==="weekly" && <DateReview key={"dates-"+key} period={r.periodKey}
            disabled={saveReflection.isPending||base!==version}
            append={r.periodKey===r.currentPeriod?line=>{
              if(text.split("\n").includes(line)){void message.info("已引用此记录");return}
              write(text+(text&&!text.endsWith("\n")?"\n":"")+line+"\n")
            }:undefined}/>}
          {r.kind==="weekly" && <DueTrials key={"due-"+key} period={r.periodKey} current={r.periodKey===r.currentPeriod}/>}
          {r.kind==="weekly" && <LearningReview key={"learning-"+key} period={r.periodKey}
            writable={r.periodKey===r.currentPeriod} disabled={saveReflection.isPending||base!==version}
            append={(line)=>{
              const existing=text.split("\n").includes(line);
              const next=existing?text:text+(text&&!text.endsWith("\n")?"\n":"")+line+"\n";
              if(!existing)write(next);
              if(next.length>20000)return;
              if(existing)void message.info("已引用此记录");
              requestAnimationFrame(()=>{
                const field=document.getElementById("reflection-body");
                if(field instanceof HTMLTextAreaElement&&field.value===next){
                  field.focus();
                  const end=existing?next.indexOf(line)+line.length:next.length;
                  field.setSelectionRange(end,end);
                }
              });
            }}/>}
          <ReviewTimeline key={key} report={r} previous={shiftPeriod(kind,r.periodKey,-1)} activity={r.activity} disabled={saveReflection.isPending} append={line=>{
            if(text.split("\n").includes(line)){void message.info("已引用此记录");return}
            write(text+(text&&!text.endsWith("\n")?"\n":"")+line)
          }}/>
          <div style={{ marginTop: 12 }}>
            <Panel no="07" title="我的复盘">
              <div className="panel-body-pad">
                <ReviewActions sections={sections} key={key} report={r} text={text} write={write} saving={saveReflection.isPending||(r.kind==="yearly"&&base!==version)}/>
                {base!==version&&<p role="alert">原复盘已更新，草稿已保留。请先复制草稿，再丢弃草稿查看最新版本。</p>}
                <Textarea
                  className="textarea"
                  id="reflection-body"
                  placeholder="这个周期做得好的、卡住的、下个周期要改的一件事…"
                  value={text} readOnly={saveReflection.isPending}
                  onKeyDown={e => saveShortcut(e, () => {
                    if (text.trim() && !saveReflection.isPending) saveReflection.mutate(text);
                  })}
                  onChange={e=>write(e.target.value)}
                  style={{ minHeight: 180 }}
                  maxLength={20000}
                />
                <ReportPreview key={key} report={r} text={text} disabled={saveReflection.isPending}
                  sections={sections} change={value=>setChoices(prev=>({...prev,[key]:value}))}/>
                <div style={{ display: "flex", flexWrap:"wrap", gap:8, alignItems: "center", justifyContent: "space-between", marginTop: 10 }}>
                  <span className="mono" style={{ fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
                    {text.length} / 20000
                  </span>
                  {saveReflection.data?.periodKey === r.periodKey && <Link to={"/notes?note="+saveReflection.data.noteId}>查看复盘笔记 →</Link>}
                  {cache.status(key, () => setFallback(prev => ({...prev,[key]:savedText})))}
                  <Button variant="primary" disabled={base!==version || saveReflection.isPending || (dirty && !text.trim())} onClick={() => saveReflection.mutate(text)}>
                    {dirty && text.trim() ? "保存并沉淀" : "同步到笔记"}
                  </Button>
                </div>
              </div>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}

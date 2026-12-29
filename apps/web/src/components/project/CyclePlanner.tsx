import { CycleTarget } from "./BoardDrag";
import { useFeedback, WorkspaceDialog, ActionMenu, ConfirmAction } from "@/components/ui/overlays";
import { Checkbox, TextInput, Textarea } from "@/components/ui/fields";
import { Combobox } from "@/components/ui/combobox";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import dayjs from "dayjs";
import { dayDiff } from "@lifeos/shared";
import { api } from "../../lib/api";
import type { Cycle, CycleSnapshot, Task } from "../../lib/types";
import { Bar, Button } from "../ui";
import { QueryError } from "../ui/query-error";
import { invalidateTaskQueries } from "./useTaskMutations";
import "./cycles.css";

export type Scope = "all" | number; // 0 表示尚未分配的未完成任务
type Dialog = "create" | "edit" | "finish" | "plan" | "history" | "cancel" | "start";
const titles = { create: "新建迭代", edit: "编辑迭代", finish: "结束迭代", plan: "从待办池排期", history: "迭代复盘",cancel:"取消计划迭代",start:"记录开轮清单" };
type Destination = "next" | "" | `${number}`;
type Preview = {
  expected:string; tasks:CycleSnapshot[]; targets:Cycle[];
  proposed:Record<"today"|"cadence",{startDay:string;endDay:string}>;
};
function CorrectPlacement({task,cycles,base}:{task:Task;cycles:Cycle[];base:string}) {
  const [value,setValue]=useState(String(task.cycleId??0));
  const qc=useQueryClient();
  const {message}=useFeedback();
  const current=String(task.cycleId??0);
  const correct=useMutation({
    mutationFn:()=>api.post(base,{taskId:task.id,expected:task.updatedAt,target:Number(value)||null}),
    onError:(e:Error)=>void message.error(e.message),
    onSettled:()=>invalidateTaskQueries(qc),
  });
  return <div className="desk-tools">
    <select aria-label={task.title+" 的修正去向"} disabled={correct.isPending} value={value} onChange={e=>setValue(e.target.value)}>
      <option value="0">待办池</option>
      {cycles.map(c=><option key={c.id} value={c.id}>{c.name} · {c.startDay} 至 {c.endDay}</option>)}
    </select>
    <ConfirmAction title="修正任务的结转去向？" description="将追加纠正记录，并保留原结算快照。"
      onConfirm={()=>correct.mutate()} okText="确认修正">
      <Button size="sm" disabled={value===current||correct.isPending}>修正结转</Button>
    </ConfirmAction>
  </div>;
}

export function CyclePlanner({ projectId, tasks, cycles, scope, change, dragging, drop, assignTasks, historyId, clearHistory }: {
  dragging?: Task; drop: (id: number, cycleId: number) => void;
  assignTasks: (ids: number[], cycleId: number) => void;
  historyId?: number;
  clearHistory: () => void;
  projectId: number; tasks: Task[]; cycles: Cycle[]; scope: Scope; change: (scope: Scope) => void;
}) {
  const { message } = useFeedback();
  const qc = useQueryClient();
  const base = `/projects/${projectId}/cycles`;
  const open = cycles.filter(c => !c.closedAt);
  const history = cycles.filter(c => c.closedAt).reverse();
  const active = open.find(c => c.id === scope);
  const pool = tasks.filter(t => !t.doneAt && !t.cycleId);
  const items = tasks.filter(t => t.cycleId === scope);
  const done = items.filter(t => t.doneAt).length;
  const [dialog, setDialog] = useState<Dialog | undefined>(() => history.some(c => c.id === historyId) ? "history" : undefined);
  const cycleName = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState({ name: "", goal: "", startDay: "", endDay: "" });
  const [ids, setIds] = useState<number[]>([]);
  const [restart, setRestart] = useState<"today"|"cadence">("today");
  const [destinations, setDestinations] = useState<Record<number,Destination>>({});
  const [reasons, setReasons] = useState<Record<number,string>>({});
  const finishUrl = base + "/" + active?.id + "/finish";
  const [expected, setExpected] = useState<string>();
  const preview = useQuery({
    queryKey:["cycle-settlement",projectId,active?.id],
    queryFn:()=>api.get<Preview>(finishUrl),enabled:dialog==="finish"&&!!active,staleTime:0,
  });
  const remaining = preview.data?.tasks.filter(t=>!t.doneAt) ?? [];
  const stale = !!expected && expected !== preview.data?.expected;
  const today = dayjs().format("YYYY-MM-DD");
  const launch = (mode: Dialog) => {
    const last = cycles.at(-1);
    const start = last && last.endDay >= today ? dayjs(last.endDay).add(1, "day") : dayjs();
    const { name, goal, startDay, endDay } = mode === "edit" && active ? active : {
      name: "迭代 " + (cycles.length + 1), goal: "", startDay: start.format("YYYY-MM-DD"), endDay: start.add(13, "day").format("YYYY-MM-DD"),
    };
    setDraft({ name, goal, startDay, endDay });
    setIds([]);
    setRestart("today");
    setDestinations({});
    setReasons({});
    setExpected(undefined);
    setDialog(mode);
  };
  const submit = useMutation({
    mutationFn: async (): Promise<Scope> => {
      if (dialog === "finish") {
        const result = await api.post<{ nextId: number | null }>(finishUrl, {
          rollover:true,restart,expected:preview.data!.expected,
          destinations:remaining.map(t=>({
            taskId:t.id,target:destinations[t.id] === "" ? null : destinations[t.id] ? Number(destinations[t.id]) || "next" : "next",
            reason:reasons[t.id],
          })),
        });
        return result.nextId ?? 0;
      }
      if (dialog === "cancel") {
        await api.post(base+"/"+active!.id+"/cancel");
        return "all";
      }
      if (dialog === "start") {
        await api.post(base+"/"+active!.id+"/start");
        return scope;
      }
      return (await api.post<Cycle>(dialog === "edit" ? base + "/" + active!.id + "/edit" : base, draft)).id;
    },
    onSuccess: async target => {
      await invalidateTaskQueries(qc);
      change(target);
      setDialog(undefined);
      void message.success("项目计划已更新");
    },
    onError: (e: Error) => {
      void message.error(e.message);
      if (dialog === "finish") void preview.refetch();
    },
  });
  const canSubmit = dialog === "plan" ? ids.length && ids.length <= 200
    : dialog === "finish" ? preview.isSuccess && !preview.isFetching && !stale
      : dialog === "start" ? !!active && !active.opening
        : dialog === "cancel" ? items.length === 0 : (draft.name.trim() && draft.startDay && draft.endDay && draft.startDay <= draft.endDay);
  const current = open.filter(c => c.startDay <= today);
  const upcoming = open.filter(c => c.startDay > today);
  const [over, setOver] = useState<number>();
  const zone = (id: number) => {
    if (!dragging || (dragging.cycleId ?? 0) === id) return {};
    return {
      "data-zone": over === id ? "over" : "ready",
      onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(id); },
      onDragLeave: () => setOver(undefined),
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        setOver(undefined);
        drop(dragging.id, id);
      },
    };
  };
  const cycleButton = (cycle: Cycle) => {
    const work = tasks.filter(t => t.cycleId === cycle.id);
    return <CycleTarget cycle={cycle.id} {...zone(cycle.id)} key={cycle.id} aria-pressed={scope === cycle.id} onClick={() => change(cycle.id)}>
      <span className="cycle-label">{cycle.name}<small>{cycle.startDay.slice(5)} → {cycle.endDay.slice(5)}{cycle.endDay < today && " · 待结算"}</small></span>
      <span className="mono">{work.filter(t => t.doneAt).length}/{work.length}</span>
    </CycleTarget>;
  };
  return <section className="cycles">
    <nav aria-label="迭代范围" className="cycle-tabs">
      <div className="scope-desktop">
        <h3>{dragging ? "松开即可排期" : "项目工作区"}</h3>
        <button aria-pressed={scope === "all"} onClick={() => change("all")}>全部任务 <span className="mono">{tasks.length}</span></button>
        <CycleTarget cycle={0} {...zone(0)} aria-pressed={scope === 0} onClick={() => change(0)}>待办池 <span className="mono">{pool.length}</span></CycleTarget>
        {!!current.length && <><h3>当前迭代</h3>{current.map(cycleButton)}</>}
        {!!upcoming.length && <><h3>后续计划</h3>{upcoming.map(cycleButton)}</>}
      </div>
      <Combobox className="scope-mobile" aria-label="工作范围" value={String(scope)}
        onChange={v => change(v === "all" ? "all" : Number(v))}
        options={[{value:"all", label:"全部任务 · " + tasks.length}, {value:"0", label:"待办池 · " + pool.length},
          ...open.map(c => ({value:String(c.id), label:c.name + (c.startDay > today ? " · 计划中" : c.endDay < today ? " · 待结算" : " · 进行中")}))]} />
      <button className="cycle-create" onClick={() => launch("create")}>＋ 新建迭代</button>
      {history.length > 0 && <button onClick={() => launch("history")}>复盘 <span className="mono">{history.length}</span></button>}
    </nav>
    {active && <div className="cycle-focus">
      <div className="cycle-row">
        <b>{active.goal || active.name}</b>
        <Button size="sm" onClick={() => launch("plan")} disabled={!pool.length}>从待办池排期</Button>
        <ActionMenu menu={{items: [
          {key:"edit", label:"编辑迭代", onClick: () => launch("edit")},
          ...(active.startDay<=today&&!active.opening?[{key:"start",label:"记录开轮清单",onClick:()=>launch("start")}]:[]),
          ...(active.startDay>today
            ? items.length === 0 ? [{key:"cancel",label:"取消计划迭代",onClick:()=>launch("cancel")}] : []
            : active === open[0] ? [{key:"finish", label:"结束迭代", onClick: () => launch("finish")}] : []),
        ]}}><Button size="sm">管理 ▾</Button></ActionMenu>
      </div>
      <div className="cycle-meter"><span>{active.startDay} 至 {active.endDay}</span><Bar value={items.length ? done / items.length : 0} />
        已完成 {done}/{items.length}</div>
      {active.opening&&<small>开轮清单 · {active.opening.tasks.length} 项</small>}
      {items.some(task => task.dueDay && task.dueDay > active.endDay) && <details>
        <summary>查看超过本轮结束日的任务</summary>
        <ul>{items.flatMap(task => task.dueDay && task.dueDay > active.endDay
          ? [<li key={task.id}>{task.title} · 超出 {dayDiff(active.endDay, task.dueDay)} 天</li>] : [])}</ul>
      </details>}
    </div>}
    <WorkspaceDialog open={!!dialog} title={dialog && titles[dialog]} onCancel={() => {
      if (submit.isPending) return;
      if (dialog === "history" && historyId) clearHistory();
      setDialog(undefined);
    }}
      afterOpenChange={open => { if (open) {cycleName.current?.focus();cycleName.current?.select();} }}
      onOk={() => {
        if (!canSubmit || submit.isPending) return;
        if (dialog === "plan" && active) {
          setDialog(undefined);
          assignTasks(ids, active.id);
        } else submit.mutate();
      }} confirmLoading={submit.isPending} okButtonProps={{ disabled: !canSubmit }}
      footer={dialog === "history" ? null : undefined} okText="确认" cancelText="取消">
      <div className="cycle-form">
        {(dialog === "create" || dialog === "edit") && <>
          <TextInput ref={cycleName} aria-label="迭代名称" maxLength={80} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
          <Textarea placeholder="本轮希望交付什么？" value={draft.goal} maxLength={300} onChange={e => setDraft({ ...draft, goal: e.target.value })} />
          <div className="cycle-row">{[7, 14, 28].map(n => <Button key={n} size="sm" disabled={!draft.startDay}
            onClick={() => setDraft({ ...draft, endDay: dayjs(draft.startDay).add(n - 1, "day").format("YYYY-MM-DD") })}>{n / 7} 周</Button>)}</div>
          <label>开始日期<TextInput type="date" value={draft.startDay} onChange={e => setDraft({ ...draft, startDay: e.target.value })} /></label>
          <label>结束日期<TextInput type="date" min={draft.startDay} value={draft.endDay} onChange={e => setDraft({ ...draft, endDay: e.target.value })} /></label>
        </>}
        {dialog === "plan" && <>
          <b>加入「{active?.name}」 · 已选 {ids.length} / 200</b>
          {pool.map(t => <Checkbox key={t.id} checked={ids.includes(t.id)} onChange={e => {
            if (e.target.checked && ids.length >= 200) {
              void message.warning("一次最多选择 200 项任务");
              return;
            }
            setIds(e.target.checked ? [...ids, t.id] : ids.filter(id => id !== t.id));
          }}>
            {t.parent ? t.parent.title + " → " : ""}{t.title}
          </Checkbox>)}
        </>}
        {dialog === "cancel" && <p>取消「{active?.name}」的空计划（{active?.startDay} 至 {active?.endDay}）？</p>}
        {dialog === "start" && <p>将当前 {items.length} 项任务保存为开轮清单，记录实际保存时间。</p>}
        {dialog === "finish" && (preview.isError ? <QueryError retry={preview.refetch} message={preview.error.message}/> :
          !preview.data || preview.isFetching ? <p role="status">正在核对任务与迭代日期…</p> : <>
          <b>「{active?.name}」已完成 {preview.data.tasks.length-remaining.length} 项，剩余 {remaining.length} 项。</b>
          {remaining.length>0 && <>
            {preview.data.targets.length===0 && <label>下一轮起算方式
              <select value={restart} onChange={e=>{
                setExpected(preview.data!.expected);
                setRestart(e.target.value==="cadence"?"cadence":"today");
              }}><option value="today">从今天重启（日期最早从下一个可用日算起）</option><option value="cadence">沿用原节奏</option></select>
            </label>}
            <small>默认转入下一轮 · {preview.data.targets[0]?.name ?? "新建迭代"} · {(preview.data.targets[0]??preview.data.proposed[restart]).startDay} 至 {(preview.data.targets[0]??preview.data.proposed[restart]).endDay}</small>
            <div className="max-h-64 overflow-auto divide-y">
              {remaining.map(t=><div key={t.id} className="grid gap-1 py-2">
                <label className="grid gap-1 break-words">{t.title} #{t.id}
                  <select aria-label={t.title+" 的去向"} value={destinations[t.id]??"next"} onChange={e=>{
                    setExpected(preview.data!.expected);
                    setDestinations({...destinations,[t.id]:e.target.value as Destination});
                  }}>
                    <option value="next">下一轮</option><option value="">待办池</option>
                    {preview.data!.targets.map(c=><option key={c.id} value={c.id}>{c.name} · {c.startDay} 至 {c.endDay}</option>)}
                  </select>
                </label>
                <TextInput aria-label={t.title+" 未完成原因"} placeholder="未完成原因（选填）" maxLength={250}
                  value={reasons[t.id]??""} onChange={e=>{setExpected(preview.data!.expected);setReasons({...reasons,[t.id]:e.target.value})}}/>
              </div>)}
            </div>
          </>}
          {stale && <div role="alert">记录有变化，请核对任务与去向后确认。
            <Button size="sm" onClick={()=>setExpected(preview.data!.expected)}>已核对</Button>
          </div>}
          <small>结算会保留本轮任务、分组与去向。任务原有截止日保持原值。</small>
        </>)}
        {dialog === "history" && history.map(c => {
          const key = (t:{id:number;createdAt?:string}) => t.id+"/"+t.createdAt;
          const started = new Set(c.opening?.tasks.map(key));
          const finished = new Set(c.snapshot?.map(key));
          const removed = c.opening?.tasks.filter(t=>!finished.has(key(t))) ?? [];
          return <details key={c.id} open={c.id === historyId || undefined}>
          <summary>{c.name} · {c.startDay} 至 {c.endDay} · 完成 {c.snapshot?.filter(t => t.doneAt).length}/{c.snapshot?.length}</summary>
          <p>{c.goal}</p>
          {c.opening && <details>
            <summary>开轮清单 · {c.opening.tasks.length} 项 · {new Date(c.opening.recordedAt).toLocaleString()}</summary>
            {c.opening.tasks.map(t=><div key={t.id}>{t.title}{removed.includes(t)?" · 本轮移出":""}</div>)}
          </details>}
          {c.snapshot?.map(t => {
            const live=tasks.find(item=>item.id===t.id&&item.createdAt===t.createdAt&&!item.doneAt);
            return <div key={t.id} className="break-words">
            {t.doneAt ? "已完成" : "未完成"} · {t.title}{c.opening&&!started.has(key(t))?" · 开轮后新增":""}
            {t.parent && <small> · 上级 {t.parent.title}</small>}
            {t.milestone && <small> · 里程碑 {t.milestone.title}</small>}
            {t.destination !== undefined && <small> · {t.destination
              ? t.destination.name+"（"+t.destination.startDay+" 至 "+t.destination.endDay+"）" : "待办池"}</small>}
            {t.reason && <p>{t.reason}</p>}
            {!t.doneAt&&live&&<CorrectPlacement task={live} cycles={open} base={base+"/"+c.id+"/correct"}/>}
          </div>})}
          {c.corrections?.map((item,index)=><p key={index} className="break-words">
            {new Date(item.at).toLocaleString()} · 修正 {item.title} · {item.from} → {item.to}
          </p>)}
        </details>})}
      </div>
    </WorkspaceDialog>
  </section>;
}

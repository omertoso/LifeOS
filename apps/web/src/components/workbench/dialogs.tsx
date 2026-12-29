import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Pause, Play, Check, Plus } from "lucide-react";
import { WorkspaceDialog, ConfirmAction } from "../ui/overlays";
import { TextInput, Textarea } from "../ui/fields";
import { Button, Segmented } from "../ui";
import { Combobox } from "../ui/combobox";
import { api } from "../../lib/api";
import type { Goal, Project, Task } from "../../lib/types";
import { readLocal, useDesk, type Session } from "./context";
export function useProjects() {
  const { data } = useQuery({ queryKey: ["projects"], queryFn: () => api.get<Project[]>("/projects") });
  return (data ?? []).map((p) => ({ value: p.id, label: p.name }));
}
export function Capture({ projectId, close }: { projectId?: number; close: () => void }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState("note");
  const [amount, price] = useState("");
  const expense = kind === "expense";
  const [text, set] = useState("");
  const [project, choose] = useState(projectId);
  const [date, day] = useState("");
  const options = useProjects();
  const value = text.trim(),
    reminder = kind === "reminder",
    task = kind === "task";
  const valid = !!value && (!reminder || !!date) && (!expense || (/^\d+(\.\d{1,2})?$/.test(amount) && Number(amount)>0));
  const link = /^https?:\/\/\S+$/i.test(value);
  const save = useMutation({
    mutationFn: async () => {
      if (expense) return api.post("/ledger",{kind:"expense",amount:Number(amount),category:value,projectId:project});
      if (kind==="proof") return api.post("/notes",{title:value.split("\n")[0]!.slice(0,120),body:value,tags:"工作台/作品",projectId:project,inbox:false});
      if (reminder)
        return api.post("/renewals", { name: value, dueDay: date, category: "other", remindDaysBefore: 1 });
      if (task) return api.post("/tasks", { title: value, projectId: project, dueDay: date || undefined });
      return api.post("/notes", {
        title: value.split("\n")[0]!.slice(0, 200),
        body: value,
        tags: kind === "decision" ? "决策" : link ? "链接" : "想法",
        projectId: project,
        inbox: true,
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries();
      close();
      toast.success(expense ? "支出已记录" : kind==="proof" ? "已加入作品集" : reminder ? "已加入到期提醒" : task && project ? "已加入项目" : "已放入收集箱");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const max = expense ? 20 : reminder ? 120 : task ? 200 : 50000;
  const submit = () => {
    if (valid && value.length <= max && !save.isPending) save.mutate();
  };
  return (
    <WorkspaceDialog
      open
      title="快速收集"
      onCancel={close}
      onOk={submit}
      okText="保存"
      confirmLoading={save.isPending}
      okButtonProps={{ disabled: !valid || value.length > max }}
    >
      <div className="desk-stack">
        <Segmented
          value={kind}
          onChange={setKind}
          options={[
            { value: "note", label: "想法 / 链接" },
            { value: "task", label: "任务" },
            { value: "reminder", label: "提醒" },
            { value: "decision", label: "决策" },
          ]}
        />
        <div className="desk-tools">{[["expense","支出"],["proof","成果"]].map(([id,label])=><Button key={id} aria-pressed={kind===id} onClick={()=>setKind(id!)}>{label}</Button>)}</div>
        {expense&&<label>金额（元）<TextInput inputMode="decimal" value={amount} onChange={e=>price(e.target.value)}/></label>}
        <Textarea
          rows={3}
          autoFocus
          placeholder={expense?"支出分类":kind==="proof"?"第一行写成果，换行补充证据":kind === "decision" ? "第一行写结论，换行补充原因" : "记下想法、任务或粘贴链接"}
          value={text}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!e.repeat) submit();
            }
          }}
        />
        {value.length > max && <small role="alert">请缩短至 {max} 字以内</small>}
        {!reminder && (
          <Combobox
            allowClear
            showSearch
            aria-label="关联项目"
            placeholder="关联项目（可选）"
            options={options}
            value={project}
            onChange={choose}
          />
        )}
        {(task || reminder) && (
          <label>
            {reminder ? "到期日 · 提前一天提醒" : "截止日（可选）"}
            <TextInput type="date" value={date} onChange={(e) => day(e.target.value)} />
          </label>
        )}
        <small className="text-mute">Enter 保存　Shift Enter 换行</small>
      </div>
    </WorkspaceDialog>
  );
}
function duration(s: Session) {
  return s.elapsed + (s.running === null ? 0 : Math.max(0, Date.now() - s.running));
}
export function Focus({
  session: s,
  update,
  close,
  blocked,
  refreshed,
}: {
  session: Session;
  update: (s?: Session) => void;
  close: () => void;
  blocked: boolean;
  refreshed: () => void;
}) {
  const { capture } = useDesk();
  const [, tick] = useState(0);
  const detail = useQuery({
    queryKey: ["focus-task", s.taskId],
    queryFn: () => api.get<Task>("/tasks/" + s.taskId),
    retry: false,
  });
  useEffect(() => {
    if (!s.running) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [s.running]);
  const connections = useQuery({
    queryKey: ["entity-links", "contributions"],
    queryFn: () => api.get<{ goal: number; project: number }[]>("/planning/goals"),
    enabled: !!detail.data?.projectId,
  });
  const goals = useQuery({
    queryKey: ["goals"],
    queryFn: () => api.get<Goal[]>("/goals"),
    enabled: !!detail.data?.projectId,
  });
  const choices = goals.data?.filter(g => g.requiresEvidence && g.stage === "active" &&
    connections.data?.some(c => c.goal === g.id && c.project === detail.data?.projectId)) ?? [];
  const seconds = Math.floor(duration(s) / 1000);
  const planned = readLocal<Record<number,number>>("planning.estimates", {})[s.taskId];
  const clock = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
  const toggle = () => update({ ...s, elapsed: duration(s), running: s.running ? null : Date.now() });
  const save = useMutation({
    mutationFn: (complete: boolean) =>
      api.post("/workbench/focus", {
        taskId: s.taskId,
        started: s.started,
        seconds,
        notes: s.notes,
        next: s.next,
        complete,
        evidence: s.evidence,
      }),
    onSuccess: () => {
      update();
      refreshed();
      toast.success("专注记录已存入笔记");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        blocked ||
        save.isPending ||
        e.repeat ||
        e.isComposing ||
        e.defaultPrevented ||
        document.querySelector(".work-confirm")
      )
        return;
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        save.mutate(true);
      }
      if (e.code === "Space" && !(e.target as HTMLElement).closest("textarea,input,button,select")) {
        e.preventDefault();
        toggle();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  return (
    <WorkspaceDialog open title="专注" width={660} onCancel={close} confirmLoading={save.isPending} footer={null}>
      <div className="desk-stack">
        <div className="desk-clock" tabIndex={0} data-initial="">
          <h2>{detail.data?.title ?? s.title}</h2>
          <strong>{clock}</strong>
          {planned && <small>本次专注 · 预计 {planned} 分钟 · {seconds >= planned*60 ? "已达预计时长" : "剩余 " + Math.ceil(planned - seconds/60) + " 分钟"}</small>}
          <div className="desk-tools justify-center">
            <Button icon={s.running ? <Pause /> : <Play />} onClick={toggle}>
              {s.running ? "暂停" : "继续"}
            </Button>
            <Button icon={<Plus />} onClick={capture}>
              速记
            </Button>
          </div>
          <small>空格 暂停或继续　J 速记　Esc 收起</small>
        </div>
        {detail.data?.notes && (
          <details>
            <summary>任务说明</summary>
            <p className="whitespace-pre-wrap">{detail.data.notes}</p>
          </details>
        )}
        <Textarea
          rows={4}
          aria-label="专注笔记"
          placeholder="工作笔记"
          value={s.notes}
          disabled={save.isPending}
          maxLength={16000}
          onChange={(e) => update({ ...s, notes: e.target.value })}
        />
        {(choices.length > 0 || s.evidence) && (
          <div className="desk-tools plan-form">
            <select aria-label="专注成果目标" disabled={save.isPending} value={s.evidence?.goal ?? ""}
              onChange={e => update({ ...s, evidence: e.target.value ?
                { goal: Number(e.target.value), kind: s.evidence?.kind ?? "work" } : undefined })}>
              <option value="">仅保存专注记录</option>
              {s.evidence && !choices.some(g => g.id === s.evidence?.goal) &&
                <option disabled value={s.evidence.goal}>请重新核对目标</option>}
              {choices.map(g => <option key={g.id} value={g.id}>笔记同时记入 · {g.title}</option>)}
            </select>
            {s.evidence && <select aria-label="专注记录类型" disabled={save.isPending} value={s.evidence.kind}
              onChange={e => update({ ...s, evidence: { goal: s.evidence!.goal, kind: e.target.value } })}>
              <option value="work">作品</option><option value="feedback">反馈</option><option value="obstacle">卡点</option>
            </select>}
          </div>
        )}
        <TextInput
          placeholder="下一步从哪里继续？"
          value={s.next}
          disabled={save.isPending}
          maxLength={1000}
          onChange={(e) => update({ ...s, next: e.target.value })}
        />
        <div className="desk-tools">
          <ConfirmAction
            title="丢弃本次计时与笔记？"
            onConfirm={() => update()}
            okText="丢弃"
            okButtonProps={{ danger: true }}
          >
            <Button size="sm" disabled={save.isPending}>
              丢弃
            </Button>
          </ConfirmAction>
          <Button className="ml-auto" onClick={() => save.mutate(false)} disabled={save.isPending}>
            保存并结束
          </Button>
          <Button
            variant="primary"
            icon={<Check />}
            title="⌘ / Ctrl Enter"
            disabled={save.isPending}
            onClick={() => save.mutate(true)}
          >
            完成任务
          </Button>
        </div>
      </div>
    </WorkspaceDialog>
  );
}

import { AnnualCommitments } from "../components/planning/AnnualCommitments";
import { QuarterProjects } from "../components/planning/QuarterProjects";
import { Outcome } from "../components/planning/Outcome";
import { GoalProgressHistory } from "../components/planning/GoalProgressHistory";
import {Strategy,Signal,quarter} from "../components/planning/Strategy";
import { useFeedback, WorkspaceDialog, ConfirmAction, ActionMenu } from "@/components/ui/overlays";
import { AutoComplete, DateField, TextInput, Textarea, NumberInput } from "@/components/ui/fields";
import { Combobox } from "@/components/ui/combobox";
import { useWorkspaceForm, WorkspaceForm, FormField } from "@/components/ui/form";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LucideCheck, LucideTrash2, LucidePencil, LucideEllipsis, LucidePause, LucideUndo2 } from "lucide-react";
import { GOAL_STATUSES, GOAL_STATUS_LABEL, goalFraction, quantizeGoalValue, type GoalStatus } from "@lifeos/shared";
import dayjs from "dayjs";
import { api } from "../lib/api";
import { deadlineLabel } from "../lib/format";
import type { Goal, Project } from "../lib/types";
import { Button, Chip, EmptyState, SegBar, Segmented, SkeletonCards, segFilled } from "../components/ui";
import { useCardGrid } from "../components/motion/Reveal";
import { byDate, useDateSort } from "../components/DateSort";
import { PageHead } from "../components/layout/PageHead";
import { EntityLinks } from "../components/EntityLinks";
import { useNavigate, useSearchParams } from "react-router-dom";

interface GoalFormValues {
  objective: string;
  projectId?: number;
  title: string;
  why?: string;
  targetValue: number;
  baseline?: number | null;
  precision: number;
  unit?: string;
  deadline?: dayjs.Dayjs | null;
}

const STAGE_CHIP: Record<GoalStatus, { tone: "yellow" | "green" | "default"; label: string }> = {
  active: { tone: "yellow", label: GOAL_STATUS_LABEL.active },
  done: { tone: "green", label: GOAL_STATUS_LABEL.done },
  archived: { tone: "default", label: GOAL_STATUS_LABEL.archived },
};
const objectivePeriod = (deadline?: string | null) => deadline
  ? `${deadline.slice(0, 4)}-Q${Math.ceil(Number(deadline.slice(5, 7)) / 3)}` : null;

export function GoalsPage() {
  const { message, modal } = useFeedback();
  const qc = useQueryClient();
  const sort = useDateSort("Goals");
  const [stageFilter, setStageFilter] = useState<"all" | GoalStatus>("all");
  const [editing, setEditing] = useState<Goal | null>(null);
  const [progressLog, setProgressLog] = useState<Goal>();
  const [rename, setRename] = useState<{ from: string; to: string; period: string | null; expectedIds: number[] }>();
  const navigate = useNavigate();
  const [kickoff, setKickoff] = useState(false);
  const [firstStep, setFirstStep] = useState("");
  const [projectName, setProjectName] = useState("");
  const [manual,setManual]=useState(false);
  const [descending, setDescending] = useState(false);
  const [plan,setPlan]=useState({baseline:"",standard:"",minutes:120});
  const [creating, setCreating] = useState(false);
  const form = useWorkspaceForm<GoalFormValues>();
  const [bumpDraft, setBumpDraft] = useState<Record<number, number>>({});
  const [searchParams, setSearchParams] = useSearchParams();

  const [year,setYear]=useState(""),[q,setQ]=useState(0);
  const edges=useQuery({queryKey:["entity-links","contributions"],queryFn:()=>api.get<{goal:number;project:number}[]>("/planning/goals")});
  const projects = useQuery({queryKey:["projects"],queryFn:()=>api.get<Project[]>("/projects")});
  const goals = useQuery({ queryKey: ["goals"], queryFn: () => api.get<Goal[]>("/goals") });

  useEffect(() => {
    const focus = searchParams.get("focus");
    if (!focus || !goals.isSuccess) return;
    const id = Number(focus);
    if (goals.data?.some((goal) => goal.id === id)) {
      setStageFilter("all");setYear("");setQ(0);
      requestAnimationFrame(() => document.getElementById(`goal-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
    }
    const next = new URLSearchParams(searchParams);
    next.delete("focus");
    setSearchParams(next, { replace: true });
  }, [goals.data, goals.isSuccess, searchParams, setSearchParams]);

  const invalidate = () => {
    void qc.invalidateQueries({queryKey:["entity-links"]});
    void qc.invalidateQueries({ queryKey: ["goals"] });
    void qc.invalidateQueries({ queryKey: ["overview"] });
  };

  const createGoal = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post("/goals", body),
    onSuccess: () => {
      invalidate();
      setCreating(false);
      if (kickoff) {
        for(const key of ["projects","tasks","reports","notes"]) void qc.invalidateQueries({queryKey:[key]});
        navigate("/");
        void message.success("项目和第一步已建立，可在今日开始专注");
      } else void message.success("关键结果已建立");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const updateGoal = useMutation({
    mutationFn: ({ id, body }: { id: number; body: Record<string, unknown> }) => api.patch(`/goals/${id}`, body),
    onSuccess: () => {
      invalidate();
      setEditing(null);
      void message.success("已保存");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const renameObjective = useMutation({
    mutationFn: (body: NonNullable<typeof rename>) => api.post("/goals/objectives/rename", body),
    onSuccess: () => {
      invalidate();
      setRename(undefined);
      void message.success("已重命名本周期目标");
    },
    onError: (error: Error) => {
      invalidate();
      void message.error(error.message);
    },
  });
  const bumpGoal = useMutation({
    mutationFn: ({ id, delta }: { id: number; delta: number }) => api.post<Goal>(`/goals/${id}/bump`, { delta }),
    onSuccess: (g: Goal) => {
      invalidate();
      setBumpDraft((d) => ({ ...d, [g.id]: 0 }));
      if (g.stage === "done") void message.success("目标达成！");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const removeGoal = useMutation({
    mutationFn: (id: number) => api.del(`/goals/${id}`),
    onSuccess: () => {
      invalidate();
      void message.success("已删除");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  /** 菜单里的删除也走确认，避免手滑 */
  const confirmRemove = (g: Goal) =>
    modal.confirm({
      title: `删除目标「${g.title}」？`,
      content: "进度记录一并移入限时回收站。",
      okText: "删除",
      cancelText: "取消",
      okButtonProps: { danger: true },
      onOk: () => removeGoal.mutateAsync(g.id).then(() => undefined),
    });

  const openEditor = (goal: Goal | null, objective = "", parent?:Goal) => {
    setKickoff(false);
    setFirstStep("");
    setProjectName("");
    setManual(!!goal?.requiresEvidence);
    setDescending(goal?.baseline != null);
    setPlan({baseline:"",standard:"",minutes:120});
    if (goal) {
      setEditing(goal);
      form.setFieldsValue({
        objective:goal.objective ?? "", projectId:undefined,
        title: goal.title,
        why: goal.why ?? undefined,
        targetValue: goal.targetValue,
        baseline: goal.baseline ?? null,
        precision: goal.precision ?? 0,
        unit: goal.unit ?? undefined,
        deadline: goal.deadline ? dayjs(goal.deadline) : null,
      });
    } else {
      setCreating(true);
      form.setFieldsValue({ objective, projectId:undefined, title: "", targetValue: 100, baseline: null, precision: 0, unit: undefined, deadline: parent ? (parent.deadline ? dayjs(parent.deadline).month(quarter(parent)*3-1).endOf("month") : null) : year||q?dayjs((year||String(new Date().getFullYear()))+"-01-01").add((q||4)*3,"month").subtract(1,"day"):null, why: undefined });
    }
  };

  const submitForm = async () => {
    const values = await form.validateFields().catch(() => null);
    if (!values) return;
    if (!manual && descending && (values.baseline == null || values.baseline <= values.targetValue)) {
      void message.warning("下降型目标的基线必须大于目标值");
      return;
    }
    const body = {
      objective:values.objective.trim(), projectId:editing || kickoff ? undefined : values.projectId,
      kickoff: !editing && kickoff ? {name:projectName.trim(),step:firstStep.trim()} : undefined,
      title: values.title,
      why: values.why || undefined,
      targetValue: manual?undefined:values.targetValue,
      baseline: manual ? undefined : descending ? values.baseline : null,
      precision: manual ? undefined : values.precision,
      outcome:manual&&!editing?plan:undefined,
      unit: values.unit || undefined,
      deadline: values.deadline ? (values.deadline as dayjs.Dayjs).format("YYYY-MM-DD") : editing?null:undefined,
    };
    if (!editing) {
      createGoal.mutate(body);
      return;
    }
    const change = { id: editing.id, body };
    if ((editing.objective ?? "") !== body.objective || objectivePeriod(editing.deadline) !== objectivePeriod(body.deadline)) {
      modal.confirm({
        title: "移动这一条关键结果？",
        content: `「${editing.title}」将进入「${body.objective || "待归类"}」 · ${objectivePeriod(body.deadline) ?? "未设期限"}。`,
        okText: "移动并保存",
        onOk: () => updateGoal.mutateAsync(change),
      });
    } else updateGoal.mutate(change);
  };

  const periodGoals=(goals.data??[]).filter(g=>(!year||g.deadline?.startsWith(year))&&(!q||quarter(g)===q));
  const visible = byDate(periodGoals, sort.order).filter((g) => stageFilter === "all" || g.stage === stageFilter);
  const objectives = [...new Set((goals.data ?? []).map(g => g.objective).filter((v):v is string => !!v))];
  const groupKey=(g:Goal)=>JSON.stringify([g.objective||"",g.deadline?.slice(0,4)??"",quarter(g)]);
  const groups = new Map<string,Goal[]>();
  for (const g of visible) {
    const key = groupKey(g);
    const group = groups.get(key) ?? [];
    group.push(g);
    groups.set(key,group);
  }
  const grid = useCardGrid(visible.map(item => item.id));

  return (
    <div>
      <PageHead
        title="OKR"
        actions={
          <>
            <Segmented
              value={stageFilter}
              onChange={setStageFilter}
              options={[{ label: "全部", value: "all" }, ...GOAL_STATUSES.map(value => ({ value, label: GOAL_STATUS_LABEL[value] }))]}
            />
            {sort.control}
            <Button variant="primary" onClick={() => openEditor(null)}>新建 OKR</Button>
          </>
        }
      />

      <Strategy all={goals.data??[]} year={year} setYear={setYear} q={q} setQ={setQ}/>
      <AnnualCommitments goals={goals.data} projects={projects.data} year={year} q={q}/>
      {goals.isError && !goals.data ? (
        <div className="panel panel-body-pad" role="alert">目标读取失败 · {goals.error.message} <Button onClick={() => void goals.refetch()}>重试</Button></div>
      ) : goals.isLoading ? (
        <SkeletonCards count={6} />
      ) : visible.length === 0 ? (
        <div className="panel" style={{ marginTop: 14 }}>
          <EmptyState code="NO GOALS">{goals.data?.length ? "当前截止日或状态下没有结果" : "先写下方向，再设定第一个可衡量的结果"}</EmptyState>
        </div>
      ) : (
        <div ref={grid.ref} className={`card-grid ${grid.className}`}>
          {[...groups].map(([key, results]) => {
            const parent=results[0]!;
            const objective=parent.objective||"";
            const all = periodGoals.filter(g => groupKey(g) === key);
            const scored = all.filter(g => g.stage !== "archived");
            const percent = scored.length ? Math.round(100 * scored.reduce((sum,g) => sum + goalFraction(g.progressValue,g.targetValue,g.baseline),0)/scored.length) : null;
            return <section key={key} style={{gridColumn:"1/-1",minWidth:0}}>
              <div className="filter-bar" style={{marginBottom:12}}>
                <Chip tone="yellow">O</Chip><b>{objective || "待归类的关键结果"}</b>
                <span className="card-meta">{parent.deadline ? parent.deadline.slice(0,4)+" Q"+quarter(parent) : "未设期限"} · {all.length} 项 KR · {percent === null ? "暂无计分" : `平均进度 ${percent}%`}</span>
                {objective && <Button size="sm" onClick={()=>openEditor(null,objective,parent)}>＋ 添加 KR</Button>}
                {objective && <Button size="sm" onClick={() => setRename({
                  from: objective, to: objective, period: objectivePeriod(parent.deadline), expectedIds: all.map(g => g.id),
                })}>重命名目标</Button>}
              </div>
              <details className="mb-3 text-sm">
                <summary>查看计分项</summary>
                <p>同周期等权平均，单项最高计 100%。状态筛选只影响卡片。搁置项退出计分。</p>
                <ul>
                  {all.map(g => <li key={g.id}>
                    {g.title} · {g.stage === "archived" ? "已搁置" : `${g.progressValue} / ${g.targetValue} · 权重 1/${scored.length}`}
                  </li>)}
                </ul>
              </details>
              <div className="card-grid">
              {results.map((g) => {
            const percent = Math.round(goalFraction(g.progressValue, g.targetValue, g.baseline) * 100);
            const deadline = deadlineLabel(g.deadline);
            const delta = bumpDraft[g.id] ?? 0;
            const quickDelta = g.baseline == null ? 1 : -1;
            const validDelta = Boolean(delta) && Math.abs(quantizeGoalValue(delta, g.precision) - delta) <= 1e-8;
            const chip = STAGE_CHIP[g.stage];
            return (
              <article className="card goal-card" key={g.id} id={`goal-${g.id}`}>
                <div className="card-head">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <h3 className="card-title">{g.title}</h3>
                      {g.stage !== "active" && <Chip tone={chip.tone === "default" ? "default" : chip.tone}>{chip.label}</Chip>}
                    </div>
                    {g.why && (
                      <div className="card-meta" style={{ display: "block" }}>
                        {g.why}
                      </div>
                    )}
                  </div>
                  <div className="card-actions">
                    <ActionMenu
                      menu={{
                        items: [
                          { key: "edit", icon: <LucidePencil />, label: "编辑" },
                          { key: "history", label: "推进记录", onClick: () => setProgressLog(g) },
                          ...(g.stage === "active"
                            ? g.requiresEvidence ? [] : [{ key: "done", icon: <LucideCheck />, label: "标记达成" }]
                            : [{ key: "reactivate", icon: <LucideUndo2 />, label: "重新进行" }]),
                          ...(g.stage !== "archived" ? [{ key: "archive", icon: <LucidePause />, label: "搁置" }] : []),
                          { type: "divider" as const },
                          { key: "delete", icon: <LucideTrash2 />, label: "删除", danger: true },
                        ],
                        onClick: ({ key }) => {
                          if (key === "edit") openEditor(g);
                          if (key === "done") updateGoal.mutate({ id: g.id, body: { stage: "done" } });
                          if (key === "reactivate") updateGoal.mutate({ id: g.id, body: { stage: "active" } });
                          if (key === "archive") updateGoal.mutate({ id: g.id, body: { stage: "archived" } });
                          if (key === "delete") confirmRemove(g);
                        },
                      }}
                    >
                      <Button variant="icon" ariaLabel="更多操作" icon={<LucideEllipsis />} />
                    </ActionMenu>
                    {/* 删除直接摆在卡片上：藏在菜单最底下等于没有 */}
                    <ConfirmAction
                      title="删除这个目标？"
                      description="进度记录一并移入限时回收站。"
                      okText="删除"
                      cancelText="取消"
                      okButtonProps={{ danger: true }}
                      onConfirm={() => removeGoal.mutate(g.id)}
                    >
                      <Button variant="icon" ariaLabel="删除目标" className="is-danger" icon={<LucideTrash2 />} />
                    </ConfirmAction>
                  </div>
                </div>

                {g.requiresEvidence?<div className="desk-tools mt-3">
                  {g.stage==="active"&&<Chip tone="yellow">待验证</Chip>}
                  <Outcome id={g.id} title={g.title} active={g.stage==="active"} done={g.stage==="done"} projects={(projects.data??[]).filter(p=>edges.data?.some(e=>e.goal===g.id&&e.project===p.id))}/>
                </div>:<div style={{ marginTop: 14 }}>
                  <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 8 }}>
                    <span className="goal-amount">
                      <b key={g.progressValue}>{g.progressValue.toLocaleString("zh-CN")}</b>
                      <span style={{ fontSize: "var(--fs-md)", color: "var(--text-3)", fontWeight: 400, marginLeft: 6 }}>
                        / {g.targetValue.toLocaleString("zh-CN")} {g.unit ?? ""}
                      </span>
                    </span>
                    <span className="mono" style={{ color: percent >= 100 ? "var(--green)" : "var(--yellow-ink)" }}>
                      {percent}%
                    </span>
                  </div>
                  <SegBar filled={segFilled(percent)} />
                  {g.baseline != null && <small>从 {g.baseline} 降至 {g.targetValue} {g.unit}</small>}
                </div>}

                {(g.progressHistory?.length ?? 0) > 0 && (
                  <details style={{ marginTop: 10, fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
                    <summary style={{ cursor: "pointer" }}>最近进度 · {g.progressHistory?.length} 条</summary>
                    <div style={{ display: "grid", gap: 4, marginTop: 7 }}>
                      {g.progressHistory?.map((entry) => (
                        <div key={entry.id} style={{ display: "flex", gap: 8, justifyContent: "space-between" }}>
                          <span>{entry.delta > 0 ? "+" : ""}{entry.delta} → {entry.valueAfter}{g.unit ?? ""}</span>
                          <span className="mono">{new Date(entry.createdAt).toLocaleDateString()}</span>
                        </div>
                      ))}
                    </div>
                    <Button size="sm" onClick={() => setProgressLog(g)}>全部推进记录</Button>
                  </details>
                )}

                <Signal goal={g} projects={(projects.data??[]).filter(p=>edges.data?.some(e=>e.goal===g.id&&e.project===p.id))}/>
                <QuarterProjects goal={g} projects={(projects.data??[]).filter(p=>edges.data?.some(e=>e.goal===g.id&&e.project===p.id))}/>
                <EntityLinks sourceType="goal" sourceId={g.id} />

                <div className="card-foot">
                  <span style={{ color: deadline?.urgent ? "var(--orange)" : undefined }}>
                    {deadline ? deadline.text : "无截止日"}
                  </span>
                  {!g.requiresEvidence && g.stage === "active" && (
                    <div style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: "auto" }}>
                      <Button size="sm" disabled={bumpGoal.isPending} ariaLabel={g.title + (quickDelta > 0 ? " +1" : " -1")}
                        onClick={() => bumpGoal.mutate({ id: g.id, delta: quickDelta })}>{quickDelta > 0 ? "+1" : "−1"}</Button>
                      <NumberInput
                        size="small"
                        value={delta || undefined}
                        placeholder="±N"
                        aria-label={g.title + " 自定义增量"}
                        onPressEnter={e => {
                          if (validDelta && !bumpGoal.isPending && !e.repeat && !e.nativeEvent.isComposing && e.keyCode !== 229)
                            bumpGoal.mutate({id: g.id, delta});
                        }}
                        onChange={(v) => setBumpDraft((d) => ({ ...d, [g.id]: v ?? 0 }))}
                        style={{ width: 64 }}
      />
                      <Button size="sm" disabled={!validDelta || bumpGoal.isPending} onClick={() => bumpGoal.mutate({ id: g.id, delta })}>
                        推进
                      </Button>
                    </div>
                  )}
                </div>
              </article>
            );
              })}
              </div>
            </section>;
          })}
        </div>
      )}

      {progressLog && <GoalProgressHistory goal={progressLog} close={() => setProgressLog(undefined)} />}
      {rename && <WorkspaceDialog open title="重命名本周期目标" onCancel={() => setRename(undefined)}
        okText="重命名" confirmLoading={renameObjective.isPending}
        okButtonProps={{disabled: !rename.to.trim() || rename.to.trim() === rename.from}}
        onOk={() => renameObjective.mutate({ ...rename, to: rename.to.trim() })}>
        <p>{rename.period ?? "未设期限"} · 更新这组 {rename.expectedIds.length} 项关键结果。</p>
        <TextInput autoFocus maxLength={120} aria-label="新的目标名称" value={rename.to}
          onChange={event => setRename({ ...rename, to: event.target.value })} />
      </WorkspaceDialog>}
      <WorkspaceDialog
        title={editing ? "编辑关键结果" : "新建 OKR"}
        open={creating || Boolean(editing)}
        onCancel={() => {
          setCreating(false);
          setEditing(null);
        }}
        onOk={() => void submitForm()}
        okText={editing ? "保存" : kickoff ? "创建并进入今日" : "创建"}
        cancelText="取消"
        okButtonProps={{disabled:(kickoff&&!firstStep.trim()) || manual&&!editing&&(!plan.baseline.trim()||!plan.standard.trim()||!Number.isInteger(plan.minutes)||plan.minutes<1||plan.minutes>10080)}}
        confirmLoading={createGoal.isPending || updateGoal.isPending}
      >
        <WorkspaceForm form={form}>
          <FormField name="objective" label="O · 目标" rules={[{required:true,whitespace:true,message:"请输入目标"}]}>
            <AutoComplete options={objectives.map(value=>({value}))} placeholder="选择已有目标，或输入新方向" maxLength={120} />
          </FormField>
          {!editing && <div className="desk-stack mb-3">
            <Button size="sm" aria-pressed={kickoff} disabled={createGoal.isPending} onClick={()=>setKickoff(!kickoff)}>
              {kickoff ? "改为关联已有项目" : "同时新建项目和第一步"}
            </Button>
            {kickoff ? <>
              <TextInput aria-label="新项目名称" placeholder="项目名称，留空沿用关键结果" maxLength={120}
                value={projectName} onChange={e=>setProjectName(e.target.value)}/>
              <TextInput aria-label="今天的第一步" placeholder="第一步，例如列出三条评审标准" maxLength={200}
                value={firstStep} onChange={e=>setFirstStep(e.target.value)}/>
            </> : <FormField name="projectId" label="关联项目"><Combobox allowClear showSearch
            placeholder="可选，保存后可继续关联项目" options={projects.data?.map(p=>({value:p.id,label:p.name}))} /></FormField>}
          </div>}
          <FormField name="title" label="KR · 关键结果" rules={[{ required: true, message: "标题不能为空" }]}>
            <TextInput placeholder="比如：今年读完 12 本书" maxLength={120} />
          </FormField>
          <FormField name="why" label="为什么想做">
            <Textarea rows={2} placeholder="给自己的理由（可选）" maxLength={500} />
          </FormField>
          {!editing && <label className="desk-tools mb-3"><input type="checkbox" checked={manual} onChange={e=>setManual(e.target.checked)}/>凭证据确认达成</label>}
          {manual&&!editing&&<div className="desk-stack mb-3">
            <TextInput aria-label="当前情况" placeholder="现在做到哪一步了？" value={plan.baseline} maxLength={500} onChange={e=>setPlan({...plan,baseline:e.target.value})}/>
            <Textarea aria-label="成功标准" placeholder="什么结果能证明你做到了？" rows={2} maxLength={500} value={plan.standard} onChange={e=>setPlan({...plan,standard:e.target.value})}/>
            <label>每周可投入分钟<TextInput type="number" aria-label="每周可投入分钟" min={1} max={10080} value={plan.minutes||""} onChange={e=>setPlan({...plan,minutes:Number(e.target.value)})}/></label>
          </div>}
          <div className={manual?"":"grid grid-cols-3 gap-x-3"}>
            {!manual&&<>
            <FormField name="targetValue" label="目标值" rules={[{ required: true }]}>
              <NumberInput min={descending ? 0 : undefined} style={{ width: "100%" }} />
            </FormField>
            <FormField name="unit" label="单位">
              <TextInput placeholder="本 / km / 元" maxLength={10} />
            </FormField>
            </>}
            <FormField name="deadline" label="截止日">
              <DateField style={{ width: "100%" }} />
            </FormField>
          </div>
          {!manual && <div className="desk-tools">
            <label><input type="checkbox" checked={descending} onChange={event => setDescending(event.target.checked)} /> 下降型指标</label>
            {descending && <FormField name="baseline" label="基线" rules={[{required:true}]}><NumberInput min={0} /></FormField>}
            <FormField name="precision" label="保留小数位">
              <Combobox options={[0, 1, 2, 3].map(value => ({ value, label: `${value} 位` }))} />
            </FormField>
          </div>}
        </WorkspaceForm>
      </WorkspaceDialog>
    </div>
  );
}

import {Agenda} from "../components/planning/Agenda";
import { QueryError } from "../components/ui/query-error";
import { useFeedback, WorkspaceDialog } from "@/components/ui/overlays";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarRange, Inbox, ListChecks, LucideTrash2, LucidePencil, LucideExternalLink, LucideFolderOpen } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { money } from "../lib/format";
import type { Project, ProjectDetail, ProjectStatus } from "../lib/types";
import { Button, Chip, EmptyState, Segmented, SkeletonCards } from "../components/ui";
import { useCardGrid } from "../components/motion/Reveal";
import { byDate, useDateSort } from "../components/DateSort";
import { PageHead } from "../components/layout/PageHead";
import { ProjectFormModal, STATUS_META } from "../components/project/ProjectFormModal";
import { UnassignedTasks } from "../components/project/UnassignedTasks";
import { prefetchPageCode } from "./routes";
import { dayDiff, localDay } from "@lifeos/shared";

type RemovalImpact = {
  cycles: number; snapshots: number; milestones: number; tasks: number; dependencies: number;
  notes: number; ledger: number; events: number; recurrences: number; leads: number; version: string;
};

export function ProjectsPage() {
  const { message } = useFeedback();
  const qc = useQueryClient();

  const [openUnassigned, setOpenUnassigned] = useState(false);
  const unassigned = useQuery({ queryKey: ["tasks", "unassigned-count"],
    queryFn: () => api.get<{ total: number }>("/tasks/unassigned-count"),
  });
  const sort = useDateSort("Projects");
  const navigate = useNavigate();
  const [filter, setFilter] = useState<"all" | ProjectStatus>("all");
  const [attentionSort, setAttentionSort] = useState("date");
  const [modal, setModal] = useState<{ open: boolean; editing: Project | null }>({ open: false, editing: null });
  const [retiring, setRetiring] = useState<Project>();
  const [reviewRemoval, setReviewRemoval] = useState(false);
  const impact = useQuery({
    queryKey: ["project-removal-impact", retiring?.id],
    queryFn: () => api.get<RemovalImpact>(`/projects/${retiring!.id}/removal-impact`),
    enabled: Boolean(retiring && reviewRemoval),
    staleTime: 0,
  });

  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<Project[]>("/projects") });

  const invalidate = () => {
    for (const key of ["projects", "project-detail", "overview", "tasks", "tasks-calendar", "calendar-events", "project-tasks"]) void qc.invalidateQueries({ queryKey: [key] });
  };

  const remove = useMutation({
    mutationFn: ({ id, version }: { id: number; version: string }) =>
      api.del(`/projects/${id}?expectedImpact=${encodeURIComponent(version)}`),
    onSuccess: () => {
      invalidate();
      setRetiring(undefined);
      void message.success("项目已移到回收站");
    },
    onError: (error: Error) => {
      void message.error(error.message);
      if (error instanceof ApiError && error.status === 409) void impact.refetch();
    },
  });
  const archive = useMutation({
    mutationFn: (id: number) => api.patch(`/projects/${id}`, { status: "archived" }),
    onSuccess: () => {
      invalidate();
      setRetiring(undefined);
      void message.success("项目已归档，可在归档列表中查看");
    },
    onError: (error: Error) => void message.error(error.message),
  });

  const openDetail = (id: number) => navigate(`/projects/${id}`);
  /** 悬停卡片时把工作区页的代码和数据提前备好，点进去即出 */
  const warmDetail = (id: number) => {
    prefetchPageCode("/projects/:id");
    void qc.prefetchQuery({
      queryKey: ["project-detail", id],
      queryFn: () => api.get<ProjectDetail>(`/projects/${id}?includeEntries=0`),
      staleTime: 15_000,
    });
  };

  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (!searchParams.has("create")) return;
    setModal({open:true,editing:null});
    const next = new URLSearchParams(searchParams);
    next.delete("create");
    setSearchParams(next,{replace:true});
  },[searchParams,setSearchParams]);
  const schedule = searchParams.get("schedule") === "all";
  function openSchedule(open: boolean) {
    const next = new URLSearchParams(searchParams);
    if (open) next.set("schedule", "all");
    else next.delete("schedule");
    setSearchParams(next, { replace: true });
  }
  const nameQuery = (searchParams.get("q") ?? "").trim();
  const rows = byDate(projects.data ?? [], sort.order).filter(p =>
    (filter === "all" ? p.status !== "archived" : p.status === filter) && (!nameQuery || p.name.includes(nameQuery)));
  if (attentionSort !== "date") rows.sort((a, b) => {
    if (attentionSort === "blocked") return (b.attention?.blocked ?? 0) - (a.attention?.blocked ?? 0);
    if (attentionSort === "milestone") return (a.attention?.nextMilestone ?? "9999").localeCompare(b.attention?.nextMilestone ?? "9999");
    return (b.attention?.idleDays ?? 0) - (a.attention?.idleDays ?? 0);
  });
  const today = localDay();
  const grid = useCardGrid(rows.map(item => item.id));

  return (
    <div className="project-index">
      {schedule&&<Agenda all close={()=>openSchedule(false)}/>}
      {openUnassigned && <UnassignedTasks projects={projects.data ?? []} close={() => setOpenUnassigned(false)} />}
      {retiring && <WorkspaceDialog open title={reviewRemoval ? `删除「${retiring.name}」` : `归档「${retiring.name}」`}
        onCancel={() => setRetiring(undefined)} confirmLoading={archive.isPending || remove.isPending}
        okText={reviewRemoval ? "确认删除" : "归档项目"}
        okButtonProps={{ danger: reviewRemoval, disabled: reviewRemoval && (!impact.data || impact.isFetching || impact.isError) }}
        onOk={() => {
          if (!reviewRemoval) archive.mutate(retiring.id);
          else if (impact.data) remove.mutate({ id: retiring.id, version: impact.data.version });
        }}>
        {!reviewRemoval ? <>
          <p>归档后保留任务、资料和迭代复盘，可随时从「已归档」查看。</p>
          <Button size="sm" onClick={() => setReviewRemoval(true)}>查看删除影响</Button>
        </> : impact.isError ? <QueryError retry={impact.refetch} /> : !impact.data || impact.isFetching ? <p>正在读取关联记录…</p> : <>
          <ul>
            <li>随项目移入回收站：{impact.data.cycles} 轮迭代（含 {impact.data.snapshots} 份快照）、{impact.data.milestones} 个里程碑</li>
            <li>保留记录并解除项目关联：{impact.data.tasks} 项任务、{impact.data.notes} 条笔记关联、{impact.data.ledger} 笔账目、{impact.data.events} 个日程、{impact.data.recurrences} 条重复规则、{impact.data.leads} 条历史线索</li>
            <li>保留 {impact.data.dependencies} 条任务依赖。</li>
          </ul>
          <p>可在 30 分钟内随项目恢复关联。重启服务会清空回收站。</p>
        </>}
      </WorkspaceDialog>}
      <PageHead
        title="项目"
        actions={<>
          <div className="project-shortcuts">
            <Button variant="ghost" onClick={() => openSchedule(true)}>
              <CalendarRange size={16} aria-hidden />跨项目排期
            </Button>
            <Button variant="ghost" onClick={() => setOpenUnassigned(true)}>
              <Inbox size={16} aria-hidden />未归项目{unassigned.data ? ` · ${unassigned.data.total}` : ""}
            </Button>
            <Button variant="ghost" onClick={() => navigate("/tasks")}>
              <ListChecks size={16} aria-hidden />全部任务
            </Button>
          </div>
          <Button variant="primary" onClick={() => setModal({ open: true, editing: null })}>
            新建项目
          </Button>
        </>}
      />

      <div className="filter-bar">
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { label: "全部", value: "all" },
            ...(Object.keys(STATUS_META) as ProjectStatus[]).map((s) => ({ label: STATUS_META[s].label, value: s })),
          ]}
        />
        <div className="project-order">
          {sort.control}
          <select aria-label="项目介入顺序" value={attentionSort} onChange={event => setAttentionSort(event.target.value)}>
            <option value="date">常规顺序</option>
            <option value="blocked">阻塞最多</option>
            <option value="milestone">里程碑最紧急</option>
            <option value="idle">最久未推进</option>
          </select>
        </div>
        <span className="mono" style={{ marginLeft: "auto", fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
          {projects.isLoading ? "…" : `${rows.length} 个`}
        </span>
      </div>

      {nameQuery && (
        <Button className="project-query" size="sm" onClick={() => {
          const next = new URLSearchParams(searchParams);
          next.delete("q");
          setSearchParams(next);
        }}>清除搜索「{nameQuery}」</Button>
      )}

      {projects.isError && !projects.data ? <QueryError retry={() => projects.refetch()} /> : projects.isLoading ? (
        <SkeletonCards count={3} />
      ) : rows.length === 0 ? (
        <section className="panel" style={{ marginTop: 14 }}>
          <EmptyState>
            <div className="project-empty">
              <LucideFolderOpen size={32} strokeWidth={1.4} aria-hidden />
              <h2>{nameQuery ? "没有匹配的项目" : projects.data?.length ? "该状态下暂无项目" : "创建第一个项目"}</h2>
              {!projects.data?.length && <p>写下想达成的结果，再拆成里程碑和任务。</p>}
              {filter !== "all" && <Button onClick={() => setFilter("all")}>查看全部项目</Button>}
              {!projects.data?.length && (
                <Button onClick={() => setModal({ open: true, editing: null })}>新建第一个项目</Button>
              )}
            </div>
          </EmptyState>
        </section>
      ) : (
        <div ref={grid.ref} className={`card-grid ${grid.className}`}>
          {rows.map((p) => {
            const meta = STATUS_META[p.status];
            return (
              <article
                className="card is-link project-card"
                key={p.id}
                role="link"
                tabIndex={0}
                aria-label={`打开项目 ${p.name}`}
                onClick={() => openDetail(p.id)}
                onMouseEnter={() => warmDetail(p.id)}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && e.key === "Enter") openDetail(p.id);
                }}
              >
                <div className="card-head">
                  <div className="project-title">
                    <LucideFolderOpen aria-hidden />
                    <h3 className="card-title">{p.name}</h3>
                  </div>
                  {/* 卡片整张可点，操作区不再冒泡 */}
                  <div className="card-actions" onClick={(e) => e.stopPropagation()}>
                    {p.entryUrl && (
                      <Button
                        variant="icon"
                        ariaLabel="打开入口"
                        title="打开入口"
                        onClick={() => window.open(p.entryUrl!, "_blank", "noopener")}
                        icon={<LucideExternalLink />}
                      />
                    )}
                    <Button
                      variant="icon"
                      ariaLabel="编辑"
                      title="编辑"
                      onClick={() => setModal({ open: true, editing: p })}
                      icon={<LucidePencil />}
                    />
                    <Button variant="icon" ariaLabel={p.status === "archived" ? "删除归档项目" : "归档或删除"}
                      title={p.status === "archived" ? "删除归档项目" : "归档或删除"}
                      onClick={() => { setRetiring(p); setReviewRemoval(p.status === "archived"); }} icon={<LucideTrash2 />} />
                  </div>
                </div>

                <div className="project-detail-line">
                  <div>
                    <Chip tone={meta.tone}>{meta.label}</Chip>
                    <p>{p.nextAction ?? "还没写下一步"}</p>
                  </div>
                  <div className="project-dial" role="progressbar" aria-label="项目进度" aria-valuenow={p.progress}>
                    <svg viewBox="0 0 80 80" fill="none" aria-hidden="true">
                      <circle cx="40" cy="40" r="39" stroke="var(--line-3)" strokeDasharray="1 4.1" />
                      <circle cx="40" cy="40" r="33" stroke="var(--line-2)" strokeWidth="4" />
                      <circle cx="40" cy="40" r="33" pathLength="100" stroke="var(--yellow)" strokeWidth="4"
                        strokeDasharray="100" strokeDashoffset={100 - p.progress} />
                    </svg>
                    <b>{p.progress}<small>%</small></b>
                  </div>
                </div>
                {p.note && <p className="project-note">{p.note}</p>}
                {p.attention && (p.status === "active" || p.status === "idea" || attentionSort !== "date") &&
                  <div className="desk-tools text-sm" aria-label="项目介入依据">
                    {(p.attention.blocked > 0 || attentionSort === "blocked") &&
                      <Chip tone={p.attention.blocked ? "yellow" : "default"}>{p.attention.blocked} 项受阻</Chip>}
                    {p.attention.nextMilestone && (attentionSort === "milestone" || dayDiff(today, p.attention.nextMilestone) <= 7) &&
                      <Chip tone="yellow">{p.attention.nextMilestone < today ? "里程碑逾期" : "最近里程碑"} · {p.attention.nextMilestone}</Chip>}
                    {(p.attention.idleDays >= 7 || attentionSort === "idle") &&
                      <small title="按最近完成任务的日期计算，无完成记录时从项目创建日算起">
                        {p.attention.idleDays} 天未完成任务
                      </small>}
                  </div>}
                <div className="project-stats">
                  <span>末级任务 <b>{p.taskDone}</b>/{p.taskTotal}</span>
                  <span>里程碑 <b>{p.milestoneDone}</b>/{p.milestoneTotal}</span>
                  {p.doingCount > 0 && <span>进行中 <b>{p.doingCount}</b></span>}
                  <span>净额 <b style={{ color: p.profitYuan > 0 ? "var(--green)" : p.profitYuan < 0 ? "var(--red)" : undefined }}>
                    {money(Math.round(p.profitYuan * 100), { sign: p.profitYuan > 0 })}
                  </b></span>
                </div>
                <div className="card-meta">
                  <span>创建 {new Date(p.createdAt).toLocaleDateString("zh-CN")}</span>
                  {p.dueDay && <span>截止 {p.dueDay}</span>}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <ProjectFormModal
        open={modal.open}
        editing={modal.editing}
        onClose={() => setModal({ open: false, editing: null })}
        onSaved={(saved, created) => {
          invalidate();
          setModal({ open: false, editing: null });
          // 新建完直接进工作区：接着拆里程碑和任务
          if (created) navigate(`/projects/${saved.id}`);
        }}
      />
    </div>
  );
}

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App, AutoComplete, DatePicker, Form, Input, Modal, Select } from "antd";
import dayjs from "dayjs";
import { TASK_PRIORITIES, TASK_PRIORITY_LABEL } from "@lifeos/shared";
import { api } from "../../lib/api";
import type { Milestone, Project, Task, TaskStage, TimeSlot } from "../../lib/types";
import { allDay, timeSlot } from "../../lib/calendar";
import { TimeField } from "../calendar/TimeField";
import { Button } from "../ui";
import { EntityLinks } from "../EntityLinks";
import { invalidateTaskQueries, useSyncFormOnOpen } from "./useTaskMutations";

/* ═══════════════════════════════════════════════════════════
   归属选择器：下拉底部带"就地新建"，不必离开任务表单去别处建项目 / 里程碑
   （value / onChange 由 Form.Item 注入，所以声明为可选）
   ═══════════════════════════════════════════════════════════ */

export function ProjectField({
  value,
  onChange,
  disabled,
}: {
  value?: number | null;
  onChange?: (id: number | null) => void;
  disabled?: boolean;
}) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [draft, setDraft] = useState("");
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<Project[]>("/projects") });

  const create = useMutation({
    mutationFn: (name: string) => api.post<Project>("/projects", { name }),
    onSuccess: (created) => {
      qc.setQueryData<Project[]>(["projects"], (old) => (old ? [created, ...old] : [created]));
      qc.invalidateQueries({ queryKey: ["overview"] });
      setDraft("");
      onChange?.(created.id);
      void message.success(`已新建项目「${created.name}」`);
    },
    onError: (e: Error) => void message.error(e.message),
  });

  return (
    <Select
      allowClear
      disabled={disabled}
      placeholder="不挂项目（留在收集箱）"
      value={value ?? undefined}
      onChange={(v) => onChange?.(v ?? null)}
      loading={projects.isLoading}
      options={(projects.data ?? []).map((p) => ({ value: p.id, label: p.name }))}
      popupMatchSelectWidth={false}
      dropdownRender={(menu) => (
        <>
          {menu}
          {/* 不要在这里 preventDefault：那会让输入框拿不到焦点（点进去也打不了字）。
              焦点落在弹层内时 rc-select 自己会保持下拉展开 */}
          <div className="sel-add">
            <Input
              size="small"
              placeholder="新项目名称，回车新建"
              value={draft}
              maxLength={120}
              onChange={(e) => setDraft(e.target.value)}
              onPressEnter={() => draft.trim() && create.mutate(draft.trim())}
            />
            <Button size="sm" disabled={!draft.trim()} onClick={() => draft.trim() && create.mutate(draft.trim())}>
              新建
            </Button>
          </div>
        </>
      )}
    />
  );
}

/** 里程碑：跟随所选项目；项目为空时不可选。下拉底部同样可就地新建 */
export function MilestoneField({
  projectId,
  value,
  onChange,
  disabled,
}: {
  projectId: number | null;
  value?: number | null;
  onChange?: (id: number | null) => void;
  disabled?: boolean;
}) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [draft, setDraft] = useState("");
  const milestones = useQuery({
    queryKey: ["milestones", projectId],
    queryFn: () => api.get<Milestone[]>(`/projects/${projectId}/milestones`),
    enabled: projectId != null,
  });

  const create = useMutation({
    mutationFn: (title: string) => api.post<Milestone>(`/projects/${projectId}/milestones`, { title }),
    onSuccess: (created) => {
      qc.setQueryData<Milestone[]>(["milestones", projectId], (old) => (old ? [...old, created] : [created]));
      qc.invalidateQueries({ queryKey: ["project-detail"] });
      setDraft("");
      onChange?.(created.id);
      void message.success(`已新建里程碑「${created.title}」`);
    },
    onError: (e: Error) => void message.error(e.message),
  });

  return (
    <Select
      allowClear
      disabled={disabled || projectId == null}
      placeholder={projectId == null ? "先选项目" : "不挂里程碑"}
      value={value ?? undefined}
      onChange={(v) => onChange?.(v ?? null)}
      loading={milestones.isLoading}
      options={(milestones.data ?? []).map((m) => ({
        value: m.id,
        label: m.doneAt ? `${m.title}（已达成）` : m.title,
      }))}
      popupMatchSelectWidth={false}
      dropdownRender={(menu) => (
        <>
          {menu}
          {projectId != null && (
            <div className="sel-add">
              <Input
                size="small"
                placeholder="新里程碑，回车新建"
                value={draft}
                maxLength={120}
                onChange={(e) => setDraft(e.target.value)}
                onPressEnter={() => draft.trim() && create.mutate(draft.trim())}
              />
              <Button size="sm" disabled={!draft.trim()} onClick={() => draft.trim() && create.mutate(draft.trim())}>
                新建
              </Button>
            </div>
          )}
        </>
      )}
    />
  );
}

/**
 * 上级任务：把当前任务变成它的子任务。
 * 候选 = 同项目下的任务，排除自己和自己的后代（挂过去会成环）。
 */
export function ParentField({
  tasks,
  selfId,
  projectId,
  value,
  onChange,
}: {
  /** 候选池（一般是项目下的全部任务，或当前页面的任务列表） */
  tasks: Task[];
  selfId?: number | null;
  projectId: number | null;
  value?: number | null;
  onChange?: (id: number | null) => void;
}) {
  const options = useMemo(() => {
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const childrenOf = new Map<number, number[]>();
    for (const t of tasks) {
      if (t.parentId == null) continue;
      childrenOf.set(t.parentId, [...(childrenOf.get(t.parentId) ?? []), t.id]);
    }
    const excluded = new Set<number>();
    if (selfId != null) {
      const walk = (id: number) => {
        excluded.add(id);
        for (const c of childrenOf.get(id) ?? []) walk(c);
      };
      walk(selfId);
    }
    const depthOf = (t: Task): number => {
      let d = 1;
      for (let cur = t.parentId; cur != null; cur = byId.get(cur)?.parentId ?? null) d++;
      return d;
    };
    return tasks
      .filter((t) => t.id !== selfId && !excluded.has(t.id) && (projectId == null || t.projectId === projectId))
      .sort((a, b) => depthOf(a) - depthOf(b))
      .map((t) => ({ value: t.id, label: `${"　".repeat(depthOf(t) - 1)}${t.title}` }));
  }, [tasks, selfId, projectId]);

  return (
    <Select
      allowClear
      disabled={options.length === 0}
      placeholder={projectId == null ? "无（作为顶层任务）" : "无（作为顶层任务）"}
      value={value ?? undefined}
      onChange={(v) => onChange?.(v ?? null)}
      options={options}
      showSearch
      optionFilterProp="label"
      popupMatchSelectWidth={false}
    />
  );
}

/* ═══════════════════════════════════════════════════════════
   任务表单（新建 / 编辑 / 在某任务下加子任务）
   ═══════════════════════════════════════════════════════════ */

interface TaskFormValues {
  title: string;
  notes?: string;
  priority: (typeof TASK_PRIORITIES)[number];
  tag?: string;
  dueDay?: dayjs.Dayjs | null;
  slot?: TimeSlot | null;
  stage: TaskStage;
  projectId?: number | null;
  milestoneId?: number | null;
  parentId?: number | null;
}

export interface TaskFormDefaults {
  dueDay?: string;
  slot?: TimeSlot | null;
  title?: string;
  projectId?: number | null;
  milestoneId?: number | null;
  stage?: TaskStage;
  /** 在某个任务下加子任务：传入父任务，项目与里程碑随之继承，且不可改 */
  parent?: Task;
}

function MoreTaskFields({ compact, children }: { compact: boolean; children: React.ReactNode }) {
  if (!compact) return <>{children}</>;
  return (
    <details className="cal-more-fields">
      <summary>更多选项 · 上级任务、阶段、优先级、标签、备注</summary>
      {children}
    </details>
  );
}

export function TaskFormModal({
  open,
  editing,
  defaults,
  actions,
  /** 候选池：不传则按编辑任务/默认项目去拉项目下的任务 */
  parentCandidates,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** null = 新建 */
  editing: Task | null;
  defaults?: TaskFormDefaults;
  actions?: React.ReactNode;
  parentCandidates?: Task[];
  onClose: () => void;
  onSaved: (task: Task) => void;
}) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm<TaskFormValues>();

  // "在某任务下加子任务"模式：父任务固定
  const fixedParent = editing ? undefined : defaults?.parent;
  const initProjectId = fixedParent ? (fixedParent.projectId ?? null) : (editing?.projectId ?? defaults?.projectId ?? null);
  const initMilestoneId = fixedParent ? (fixedParent.milestoneId ?? null) : (editing?.milestoneId ?? defaults?.milestoneId ?? null);
  const initParentId = fixedParent?.id ?? editing?.parentId ?? null;

  const watchProject = Form.useWatch("projectId", form);
  const watchParent = Form.useWatch("parentId", form);
  const dueDay = Form.useWatch("dueDay", form);
  const poolProjectId = parentCandidates || fixedParent ? null : watchProject;
  // 没给候选池时，拉"项目下的全部任务"来选上级
  const pool = useQuery({
    queryKey: ["project-tasks", poolProjectId],
    queryFn: async () => (poolProjectId == null ? [] : ((await api.get<{ tasks: Task[] }>(`/projects/${poolProjectId}`)).tasks ?? [])),
    enabled: open && !parentCandidates && poolProjectId != null,
  });
  const candidates = parentCandidates ?? pool.data ?? [];

  const tags = useQuery({
    queryKey: ["task-tags"],
    queryFn: () => api.get<string[]>("/tasks/tags"),
    enabled: open,
  });

  const calendarCreate = !editing && !!defaults?.dueDay;
  const initialDay = editing ? editing.dueDay : defaults?.dueDay;
  const initials: TaskFormValues = {
    title: editing?.title ?? defaults?.title ?? "",
    notes: editing?.notes ?? undefined,
    priority: editing?.priority ?? "normal",
    tag: editing?.tag ?? undefined,
    dueDay: initialDay ? dayjs(initialDay) : null,
    slot: editing ? timeSlot(editing) : defaults?.slot ?? null,
    stage: editing?.stage ?? defaults?.stage ?? "todo",
    projectId: initProjectId,
    milestoneId: initMilestoneId,
    parentId: initParentId,
  };

  // 表单实例跨次打开复用，值会留在 store 里；每次打开时按当前任务重填一遍
  useSyncFormOnOpen(open, form, initials, editing?.id ?? `new:${defaults?.parent?.id ?? "task"}`);

  const save = useMutation({
    mutationFn: async (v: TaskFormValues) => {
      const parentId = fixedParent?.id ?? v.parentId ?? null;
      const body = {
        title: v.title.trim(),
        notes: v.notes?.trim() || null,
        priority: v.priority,
        tag: v.tag?.trim() || null,
        dueDay: v.dueDay ? v.dueDay.format("YYYY-MM-DD") : null,
        ...(v.dueDay && v.slot ? v.slot : allDay),
        stage: v.stage,
        // 挂了上级任务：项目与里程碑由后端从父任务继承
        projectId: parentId ? undefined : (v.projectId ?? null),
        milestoneId: parentId ? undefined : (v.milestoneId ?? null),
        parentId,
      };
      return editing ? api.patch<Task>(`/tasks/${editing.id}`, body) : api.post<Task>("/tasks", body);
    },
    onSuccess: (task) => {
      invalidateTaskQueries(qc);
      void message.success(
        editing ? "已保存" : fixedParent ? `已添加到「${fixedParent.title}」` : task.projectId ? "已创建并归入项目" : task.dueDay ? "已加入日历和任务列表" : "已加入收集箱",
      );
      onSaved(task);
    },
    onError: (e: Error) => void message.error(e.message),
  });

  const submit = () => {
    if (save.isPending) return;
    void form.validateFields().then(v => save.mutate(v)).catch(() => undefined);
  };

  return (
    <Modal
      title={calendarCreate ? "新建待办" : editing ? "编辑任务" : fixedParent ? `新建子任务 · ${fixedParent.title}` : "新建任务"}
      open={open}
      onCancel={onClose}
      onOk={submit}
      okText={editing ? "保存" : "创建"}
      cancelText="取消"
      confirmLoading={save.isPending}
      width={620}
      destroyOnHidden
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={initials}
        preserve={false}
        onValuesChange={(changed) => {
          if ("dueDay" in changed && !changed.dueDay) form.setFieldValue("slot", null);
          // 换了项目：原来的里程碑与上级任务都不再适用，清掉
          if ("projectId" in changed) form.setFieldsValue({ milestoneId: null, parentId: null });
          // 选了上级任务：项目与里程碑跟随它
          if ("parentId" in changed) {
            const p = changed.parentId == null ? undefined : candidates.find((t) => t.id === changed.parentId);
            form.setFieldsValue({ projectId: p?.projectId ?? null, milestoneId: p?.milestoneId ?? null });
          }
        }}
      >
        <Form.Item name="title" label="标题" rules={[{ required: true, whitespace: true, message: "标题不能为空" }]}>
          <Input placeholder="要做什么？" maxLength={200} autoFocus onPressEnter={event => {
            if (calendarCreate && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }} />
        </Form.Item>

        <div className="cal-date-fields">
          <Form.Item name="dueDay" label="截止日">
            <DatePicker style={{ width: "100%" }} placeholder="可选" />
          </Form.Item>
          {dueDay && <Form.Item name="slot" label="时间段"><TimeField /></Form.Item>}
        </div>

        <div className="grid grid-cols-2 gap-x-3">
          <Form.Item name="projectId" label="所属项目" extra={fixedParent ? "子任务跟随上级任务" : undefined}>
            <ProjectField disabled={Boolean(fixedParent)} />
          </Form.Item>
          <Form.Item name="milestoneId" label="里程碑">
            <MilestoneField projectId={watchProject ?? null} disabled={Boolean(fixedParent) || Boolean(watchParent)} />
          </Form.Item>
        </div>

        <MoreTaskFields compact={calendarCreate}>
          <div className="grid grid-cols-2 gap-x-3">
            {fixedParent ? (
              <Form.Item label="上级任务">
                <Input value={fixedParent.title} disabled />
              </Form.Item>
            ) : (
              <Form.Item
                name="parentId"
                label="上级任务"
                extra={watchParent ? "项目与里程碑跟随上级任务" : "可选：选了就成为它的子任务"}
              >
                <ParentField tasks={candidates} selfId={editing?.id ?? null} projectId={watchProject ?? null} />
              </Form.Item>
            )}
            <Form.Item name="stage" label="阶段">
              <Select
                options={[
                  { value: "todo", label: "待办" },
                  { value: "doing", label: "进行中" },
                ]}
              />
            </Form.Item>
          </div>

          <div className="grid grid-cols-2 gap-x-3">
            <Form.Item name="priority" label="优先级">
              <Select options={TASK_PRIORITIES.map((p) => ({ value: p, label: TASK_PRIORITY_LABEL[p] }))} />
            </Form.Item>
            <Form.Item name="tag" label="标签">
              <AutoComplete placeholder="工作 / 生活…" maxLength={20} options={tags.data?.map(value => ({ value }))} />
            </Form.Item>
          </div>

          <Form.Item name="notes" label="备注">
            <Input.TextArea rows={3} placeholder="补充细节（可选）" maxLength={2000} />
          </Form.Item>
        </MoreTaskFields>
      </Form>
      {actions}
      {editing && <EntityLinks sourceType="task" sourceId={editing.id} />}
    </Modal>
  );
}

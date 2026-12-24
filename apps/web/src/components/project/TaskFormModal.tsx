import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App, AutoComplete, Checkbox, DatePicker, Form, Input, InputNumber, Modal, Select } from "antd";
import dayjs from "dayjs";
import {
  RECURRENCE_FREQ_LABEL,
  RECURRENCE_FREQS,
  TASK_PRIORITIES,
  TASK_PRIORITY_LABEL,
  WEEKDAY_LABELS,
  firstOccurrenceOnOrAfter,
  isoWeekday,
  localDay,
  nextOccurrenceAfter,
  normalizeRecurrenceRule,
  weekdayLabel,
  type RecurrenceFreq,
} from "@lifeos/shared";
import { api } from "../../lib/api";
import type { Milestone, Project, Task, TaskSettleResult, TaskStage } from "../../lib/types";
import { Button } from "../ui";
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
  repeat: "none" | RecurrenceFreq;
  weekdays?: number[];
  monthDay?: number;
  startDay?: dayjs.Dayjs | null;
  endDay?: dayjs.Dayjs | null;
  stage: TaskStage;
  projectId?: number | null;
  milestoneId?: number | null;
  parentId?: number | null;
}

export interface TaskFormDefaults {
  title?: string;
  projectId?: number | null;
  milestoneId?: number | null;
  stage?: TaskStage;
  /** 在某个任务下加子任务：传入父任务，项目与里程碑随之继承，且不可改 */
  parent?: Task;
}

export function TaskFormModal({
  open,
  editing,
  defaults,
  /** 候选池：不传则按编辑任务/默认项目去拉项目下的任务 */
  parentCandidates,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** null = 新建 */
  editing: Task | null;
  defaults?: TaskFormDefaults;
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

  const poolProjectId = parentCandidates || fixedParent ? null : initProjectId;
  // 没给候选池时，拉"项目下的全部任务"来选上级
  const pool = useQuery({
    queryKey: ["project-tasks", poolProjectId],
    queryFn: async () => (poolProjectId == null ? [] : ((await api.get<{ tasks: Task[] }>(`/projects/${poolProjectId}`)).tasks ?? [])),
    enabled: open && !parentCandidates && poolProjectId != null,
  });
  const candidates = parentCandidates ?? pool.data ?? [];

  const initials: TaskFormValues = {
    title: editing?.title ?? defaults?.title ?? "",
    notes: editing?.notes ?? undefined,
    priority: editing?.priority ?? "normal",
    tag: editing?.tag ?? undefined,
    dueDay: editing?.dueDay ? dayjs(editing.dueDay) : null,
    repeat: editing?.recurrence?.freq ?? "none",
    weekdays: editing?.recurrence?.weekdays?.length ? editing.recurrence.weekdays : [isoWeekday(localDay())],
    monthDay: editing?.recurrence?.monthDay ?? dayjs().date(),
    startDay: editing?.recurrence ? dayjs(editing.recurrence.startDay) : dayjs(),
    endDay: editing?.recurrence?.endDay ? dayjs(editing.recurrence.endDay) : null,
    stage: editing?.stage ?? defaults?.stage ?? "todo",
    projectId: initProjectId,
    milestoneId: initMilestoneId,
    parentId: initParentId,
  };

  // 表单实例跨次打开复用，值会留在 store 里；每次打开时按当前任务重填一遍
  useSyncFormOnOpen(open, form, initials, editing?.id ?? `new:${defaults?.parent?.id ?? "task"}`);

  const watchProject = Form.useWatch("projectId", form);
  const watchParent = Form.useWatch("parentId", form);
  const watchRepeat = Form.useWatch("repeat", form) as TaskFormValues["repeat"] | undefined;
  const watchWeekdays = Form.useWatch("weekdays", form) as number[] | undefined;
  const watchMonthDay = Form.useWatch("monthDay", form) as number | undefined;
  const watchStartDay = Form.useWatch("startDay", form) as dayjs.Dayjs | null | undefined;
  const watchEndDay = Form.useWatch("endDay", form) as dayjs.Dayjs | null | undefined;

  /** 循环任务详情（含完成 / 跳过历史） */
  const detail = useQuery({
    queryKey: ["task", editing?.id],
    queryFn: () => api.get<Task>(`/tasks/${editing?.id}`),
    enabled: open && editing?.recurrence != null,
  });
  const refreshDetail = () => {
    invalidateTaskQueries(qc);
    void qc.invalidateQueries({ queryKey: ["task", editing?.id] });
  };
  const settle = useMutation({
    mutationFn: ({ id, action }: { id: number; action: "toggle" | "skip" }) =>
      api.post<TaskSettleResult>(`/tasks/${id}/${action}`),
    onSuccess: (res) => {
      refreshDetail();
      const what = res.status === "skipped" ? "已跳过本次" : "已完成本次";
      if (res.ended) void message.success(`${what}，循环已结束`);
      else if (res.nextDueDay) void message.success(`${what}，下次 ${res.nextDueDay.slice(5)}`);
    },
    onError: (e: Error) => void message.error(e.message),
  });

  const today = localDay();
  const previewRule = (() => {
    if (!watchRepeat || watchRepeat === "none") return null;
    const startDay = (watchStartDay ?? dayjs()).format("YYYY-MM-DD");
    const rule = normalizeRecurrenceRule({
      freq: watchRepeat,
      weekdays: watchWeekdays ?? [],
      monthDay: watchMonthDay ?? null,
      startDay,
      endDay: watchEndDay ? watchEndDay.format("YYYY-MM-DD") : null,
    });
    if (rule.endDay && rule.endDay < rule.startDay) return { rule, first: null, invalid: "结束日期不能早于开始日期" };
    if (rule.freq === "weekly" && rule.weekdays.length === 0) return { rule, first: null, invalid: "每周循环至少要选一天" };
    let first = firstOccurrenceOnOrAfter(rule, today > rule.startDay ? today : rule.startDay);
    // 编辑已有循环：已经完成 / 跳过的日期不再当作「接下来执行」
    const taken = new Set((detail.data?.occurrences ?? []).map((o) => o.day));
    while (first && taken.has(first)) first = nextOccurrenceAfter(rule, first);
    return { rule, first, invalid: first ? null : "结束日期之前没有可执行的日期" };
  })();

  const save = useMutation({
    mutationFn: async (v: TaskFormValues) => {
      const parentId = fixedParent?.id ?? v.parentId ?? null;
      const base = {
        title: v.title.trim(),
        notes: v.notes?.trim() || null,
        priority: v.priority,
        tag: v.tag?.trim() || null,
        stage: v.stage,
        // 挂了上级任务：项目与里程碑由后端从父任务继承
        projectId: parentId ? undefined : (v.projectId ?? null),
        milestoneId: parentId ? undefined : (v.milestoneId ?? null),
        parentId,
      };
      let body: Record<string, unknown>;
      if (v.repeat === "none") {
        body = {
          ...base,
          dueDay: v.dueDay ? v.dueDay.format("YYYY-MM-DD") : null,
          ...(editing?.recurrence ? { recurrence: null } : {}),
        };
      } else {
        body = {
          ...base,
          recurrence: {
            freq: v.repeat,
            weekdays: v.repeat === "weekly" ? (v.weekdays ?? []) : undefined,
            monthDay: v.repeat === "monthly" ? v.monthDay : undefined,
            startDay: (v.startDay ?? dayjs()).format("YYYY-MM-DD"),
            endDay: v.endDay ? v.endDay.format("YYYY-MM-DD") : null,
          },
        };
      }
      return editing ? api.patch<Task>(`/tasks/${editing.id}`, body) : api.post<Task>("/tasks", body);
    },
    onSuccess: (task) => {
      invalidateTaskQueries(qc);
      void message.success(
        editing ? "已保存" : fixedParent ? `已添加到「${fixedParent.title}」` : task.projectId ? "已创建并归入项目" : "已加入收集箱",
      );
      onSaved(task);
    },
    onError: (e: Error) => void message.error(e.message),
  });

  return (
    <Modal
      title={editing ? "编辑任务" : fixedParent ? `新建子任务 · ${fixedParent.title}` : "新建任务"}
      open={open}
      onCancel={onClose}
      onOk={() =>
        form
          .validateFields()
          .then((v) => {
            if (!v.title.trim()) return;
            if (previewRule?.invalid) {
              void message.error(previewRule.invalid);
              return;
            }
            save.mutate(v);
          })
          .catch(() => undefined)
      }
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
          // 换了项目：原来的里程碑与上级任务都不再适用，清掉
          if ("projectId" in changed) form.setFieldsValue({ milestoneId: null, parentId: null });
          // 选了上级任务：项目与里程碑跟随它
          if ("parentId" in changed) {
            const p = changed.parentId == null ? undefined : candidates.find((t) => t.id === changed.parentId);
            form.setFieldsValue({ projectId: p?.projectId ?? null, milestoneId: p?.milestoneId ?? null });
          }
        }}
      >
        {editing?.recurrence && (
          <div
            style={{
              marginBottom: 14,
              padding: "10px 12px",
              border: "1px solid var(--line)",
              borderRadius: 8,
              background: "var(--bg-2)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className="chip chip--blue">{editing.recurrenceLabel ?? "循环"}</span>
              {detail.data?.doneAt ?? editing.doneAt ? (
                <span style={{ fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>系列已结束</span>
              ) : (
                <span style={{ fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
                  下一次 {detail.data?.dueDay ?? editing.dueDay}
                  {(detail.data?.dueDay ?? editing.dueDay) ? `（${weekdayLabel(detail.data?.dueDay ?? editing.dueDay ?? "")}）` : ""}
                </span>
              )}
              {!(detail.data?.doneAt ?? editing.doneAt) && (
                <span style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={settle.isPending}
                    onClick={() => settle.mutate({ id: editing.id, action: "skip" })}
                  >
                    跳过本次
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={settle.isPending}
                    onClick={() => settle.mutate({ id: editing.id, action: "toggle" })}
                  >
                    完成本次
                  </Button>
                </span>
              )}
            </div>
            {(detail.data?.occurrences?.length ?? 0) > 0 && (
              <div style={{ marginTop: 8, borderTop: "1px dashed var(--line)", paddingTop: 8 }}>
                <div className="label-caps" style={{ marginBottom: 4 }}>历史记录</div>
                <div style={{ maxHeight: 96, overflowY: "auto", display: "flex", flexDirection: "column", gap: 2 }}>
                  {detail.data?.occurrences?.map((o) => (
                    <div key={o.day} className="mono" style={{ display: "flex", gap: 8, fontSize: "var(--fs-xs)", color: "var(--text-3)" }}>
                      <span>{o.day}</span>
                      <span style={{ color: o.status === "done" ? "var(--green)" : "var(--text-4)" }}>
                        {o.status === "done" ? "已完成" : "已跳过"}
                      </span>
                      <span>{dayjs(o.actedAt).format("MM-DD HH:mm")} 记录</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <Form.Item name="title" label="标题" rules={[{ required: true, whitespace: true, message: "标题不能为空" }]}>
          <Input placeholder="要做什么？" maxLength={200} autoFocus />
        </Form.Item>

        <div className="grid grid-cols-2 gap-x-3">
          <Form.Item name="projectId" label="所属项目" extra={fixedParent ? "子任务跟随上级任务" : undefined}>
            <ProjectField disabled={Boolean(fixedParent)} />
          </Form.Item>
          <Form.Item name="milestoneId" label="里程碑">
            <MilestoneField projectId={watchProject ?? null} disabled={Boolean(fixedParent) || Boolean(watchParent)} />
          </Form.Item>
        </div>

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

        <div className="grid grid-cols-3 gap-x-3">
          <Form.Item name="priority" label="优先级">
            <Select options={TASK_PRIORITIES.map((p) => ({ value: p, label: TASK_PRIORITY_LABEL[p] }))} />
          </Form.Item>
          <Form.Item name="tag" label="标签">
            <AutoComplete placeholder="工作 / 生活…" maxLength={20} options={[]} />
          </Form.Item>
          <Form.Item name="repeat" label="重复">
            <Select
              options={[
                { value: "none", label: "不重复" },
                ...RECURRENCE_FREQS.map((f) => ({ value: f, label: RECURRENCE_FREQ_LABEL[f] })),
              ]}
            />
          </Form.Item>
        </div>

        {watchRepeat && watchRepeat !== "none" ? (
          <div
            style={{
              marginBottom: 14,
              padding: "10px 12px 0",
              border: "1px solid var(--line)",
              borderRadius: 8,
              background: "var(--bg-2)",
            }}
          >
            <div className="grid grid-cols-2 gap-x-3">
              <Form.Item name="startDay" label="首次日期" rules={[{ required: true, message: "请选择开始日期" }]}>
                <DatePicker style={{ width: "100%" }} />
              </Form.Item>
              <Form.Item name="endDay" label="结束日期" tooltip="留空即永不结束">
                <DatePicker style={{ width: "100%" }} placeholder="留空 = 永不结束（默认）" />
              </Form.Item>
            </div>

            {watchRepeat === "weekly" && (
              <Form.Item name="weekdays" label="每周哪几天" rules={[{ required: true, message: "至少选一天" }]}>
                <Checkbox.Group
                  options={WEEKDAY_LABELS.map((label, i) => ({ value: i + 1, label: `周${label}` }))}
                />
              </Form.Item>
            )}

            {watchRepeat === "monthly" && (
              <Form.Item
                name="monthDay"
                label="每月几号"
                rules={[{ required: true, message: "请填写 1–31" }]}
                extra="遇没有这一天的月份，按当月最后一天执行"
              >
                <InputNumber min={1} max={31} precision={0} addonAfter="日" style={{ width: 150 }} />
              </Form.Item>
            )}

            <div className="mono" style={{ marginBottom: 10, fontSize: "var(--fs-xs)", color: previewRule?.invalid ? "var(--orange)" : "var(--text-3)" }}>
              {previewRule?.invalid
                ? previewRule.invalid
                : previewRule?.first
                  ? `${editing?.recurrence ? "接下来执行" : "首次执行"} ${previewRule.first}（${weekdayLabel(previewRule.first)}） · ${
                      previewRule.rule.endDay ? `到 ${previewRule.rule.endDay} 结束` : "永不结束"
                    }`
                  : null}
            </div>
          </div>
        ) : (
          <Form.Item name="dueDay" label="截止日">
            <DatePicker style={{ width: 220 }} placeholder="可选" />
          </Form.Item>
        )}

        <Form.Item name="notes" label="备注">
          <Input.TextArea rows={3} placeholder="补充细节（可选）" maxLength={2000} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

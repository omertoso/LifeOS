import { useFeedback, WorkspaceDialog } from "@/components/ui/overlays";
import { DateField, TextInput, Textarea } from "@/components/ui/fields";
import { Combobox } from "@/components/ui/combobox";
import { useWorkspaceForm, WorkspaceForm, FormField } from "@/components/ui/form";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import dayjs, { type Dayjs } from "dayjs";
import { api } from "../../lib/api";
import type { Milestone, Project, ProjectStatus } from "../../lib/types";
import { useSyncFormOnOpen } from "./useTaskMutations";
import { PauseProject } from "./PauseProject";

export const STATUS_META: Record<ProjectStatus, { label: string; tone: "yellow" | "blue" | "default" | "green" }> = {
  active: { label: "进行中", tone: "yellow" },
  idea: { label: "想法", tone: "blue" },
  paused: { label: "暂停", tone: "default" },
  archived: { label: "已归档", tone: "default" },
  done: { label: "已完成", tone: "green" },
};

export const STATUS_OPTIONS = (Object.keys(STATUS_META) as ProjectStatus[]).map((s) => ({ value: s, label: STATUS_META[s].label }));

/* ───────── 项目表单（新建 / 编辑） ───────── */
interface ProjectFormValues {
  name: string;
  status: ProjectStatus;
  nextAction?: string;
  dueDay?: Dayjs | null;
  entryUrl?: string;
  note?: string;
}

/** 新建接口的字段是 optional（不接受 null），空值一律不带 */
const compact = <T extends object>(body: T): T =>
  Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined && v !== null)) as T;

/** 发给接口的项目字段：日期已是 YYYY-MM-DD 字符串 */
interface ProjectBody {
  name: string;
  status: ProjectStatus;
  nextAction?: string;
  dueDay?: string | null;
  entryUrl?: string;
  note?: string;
}

export function ProjectFormModal({
  open,
  editing,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** null = 新建 */
  editing: Project | null;
  onClose: () => void;
  /** 返回保存后的项目（新建后可以直接进工作区） */
  onSaved: (project: Project, created: boolean) => void;
}) {
  const { message } = useFeedback();
  const qc = useQueryClient();
  const form = useWorkspaceForm<ProjectFormValues>();
  const nameField = useRef<HTMLInputElement>(null);
  const [pauseValues, setPauseValues] = useState<ProjectFormValues>();

  const initials: ProjectFormValues = {
    name: editing?.name ?? "",
    status: editing?.status ?? "active",
    nextAction: editing?.nextAction ?? undefined,
    dueDay: editing?.dueDay ? dayjs(editing.dueDay) : null,
    entryUrl: editing?.entryUrl ?? undefined,
    note: editing?.note ?? undefined,
  };
  useSyncFormOnOpen(open, form, initials, editing?.id ?? "new-project");

  const save = useMutation({
    mutationFn: ({ values: v, holdTaskIds }: { values: ProjectFormValues; holdTaskIds?: number[] }) => {
      const base: ProjectBody = {
        name: v.name.trim(),
        status: v.status,
        nextAction: v.nextAction?.trim() || undefined,
        dueDay: v.dueDay ? v.dueDay.format("YYYY-MM-DD") : null,
        entryUrl: v.entryUrl?.trim() || undefined,
        note: v.note?.trim() || undefined,
      };
      return editing
        ? api.patch<Project>(`/projects/${editing.id}`, { ...base, holdTaskIds })
        : api.post<Project>("/projects", compact(base));
    },
    onSuccess: (saved) => {
      setPauseValues(undefined);
      for (const key of ["projects", "project-detail", "overview", "tasks", "tasks-calendar", "calendar-events", "project-tasks"]) void qc.invalidateQueries({ queryKey: [key] });
      void message.success(editing ? "已保存" : "项目已建立");
      onSaved(saved, !editing);
    },
    onError: (e: Error) => void message.error(e.message),
  });

  const submit = () => {
    if (!save.isPending) void form.validateFields().then(values => {
      if (editing && editing.status !== "paused" && values.status === "paused") setPauseValues(values);
      else save.mutate({values});
    }).catch(() => undefined);
  };
  return (
    <>
    <WorkspaceDialog
      title={editing ? "编辑项目" : "新建项目"}
      open={open}
      onCancel={onClose}
      afterOpenChange={visible => { if (visible) nameField.current?.focus(); }}
      onOk={submit}
      okText={editing ? "保存" : "创建"}
      cancelText="取消"
      confirmLoading={save.isPending}
      width={560}
    >
      <WorkspaceForm form={form} initialValues={initials}>
        <div className="grid grid-cols-[1fr_120px] gap-x-3">
          <FormField name="name" label="项目名称" rules={[{ required: true, whitespace: true, message: "名称不能为空" }]}>
            <TextInput ref={nameField} placeholder="比如：LifeOS 迭代" maxLength={120} onPressEnter={event => {
              if (event.nativeEvent.isComposing || event.keyCode === 229 || event.repeat) return;
              event.preventDefault();
              submit();
            }} />
          </FormField>
          <FormField name="status" label="状态">
            <Combobox options={STATUS_OPTIONS} />
          </FormField>
        </div>
        <FormField name="nextAction" label="下一步做什么">
          <TextInput placeholder="一句话写清下一个具体动作" maxLength={200} />
        </FormField>
        <div className="grid grid-cols-2 gap-x-3">
          <FormField name="dueDay" label="截止日期">
            <DateField style={{ width: "100%" }} placeholder="可选" />
          </FormField>
          <FormField name="entryUrl" label="入口地址（可选）">
            <TextInput placeholder="仓库 / 站点 / 后台" maxLength={500} />
          </FormField>
        </div>
        <FormField name="note" label="备注">
          <Textarea rows={2} maxLength={1000} placeholder="范围、验收标准…（可选）" />
        </FormField>
      </WorkspaceForm>
    </WorkspaceDialog>
    {open && editing && pauseValues && <PauseProject projectId={editing.id} pending={save.isPending}
      cancel={() => setPauseValues(undefined)} accept={holdTaskIds => save.mutate({values:pauseValues,holdTaskIds})} />}
    </>
  );
}

/** 发给接口的里程碑字段 */
interface MilestoneBody {
  title: string;
  dueDay?: string | null;
  note?: string | null;
  predecessorId?: number | null;
}

/* ───────── 里程碑表单（新建 / 编辑） ───────── */
interface MilestoneFormValues {
  title: string;
  dueDay?: Dayjs | null;
  note?: string;
  predecessorId?: number | null;
}

export function MilestoneFormModal({
  open,
  projectId,
  editing,
  onClose,
}: {
  open: boolean;
  projectId: number;
  /** null = 新建 */
  editing: Milestone | null;
  onClose: () => void;
}) {
  const { message } = useFeedback();
  const qc = useQueryClient();
  const form = useWorkspaceForm<MilestoneFormValues>();
  const milestoneQuery = useQuery({
    queryKey: ["milestones", projectId],
    queryFn: () => api.get<Milestone[]>(`/projects/${projectId}/milestones`),
    enabled: open,
  });

  const initials: MilestoneFormValues = {
    title: editing?.title ?? "",
    dueDay: editing?.dueDay ? dayjs(editing.dueDay) : null,
    note: editing?.note ?? undefined,
    predecessorId: editing?.predecessorId ?? null,
  };
  useSyncFormOnOpen(open, form, initials, editing?.id ?? `new-milestone:${projectId}`);

  const save = useMutation({
    mutationFn: (v: MilestoneFormValues) => {
      const base: MilestoneBody = {
        title: v.title.trim(),
        dueDay: v.dueDay ? v.dueDay.format("YYYY-MM-DD") : null,
        note: v.note?.trim() || undefined,
        predecessorId: v.predecessorId ?? null,
      };
      return editing
        ? api.patch<Milestone>(`/milestones/${editing.id}`, { ...base, note: base.note ?? null })
        : api.post<Milestone>(`/projects/${projectId}/milestones`, compact(base));
    },
    onSuccess: () => {
      for (const key of ["milestones", "project-detail", "projects"]) void qc.invalidateQueries({ queryKey: [key] });
      void message.success(editing ? "已保存" : "里程碑已添加");
      onClose();
    },
    onError: (e: Error) => void message.error(e.message),
  });

  return (
    <WorkspaceDialog
      title={editing ? "编辑里程碑" : "添加里程碑"}
      open={open}
      onCancel={onClose}
      onOk={() =>
        form
          .validateFields()
          .then((v) => save.mutate(v))
          .catch(() => undefined)
      }
      okText={editing ? "保存" : "添加"}
      cancelText="取消"
      confirmLoading={save.isPending}
      width={480}
    >
      <WorkspaceForm form={form} initialValues={initials}>
        <FormField name="title" label="里程碑名称" rules={[{ required: true, whitespace: true, message: "名称不能为空" }]}>
          <TextInput placeholder="比如：MVP 上线" maxLength={120} data-initial="" />
        </FormField>
        <FormField name="dueDay" label="目标日期">
          <DateField style={{ width: "100%" }} placeholder="可选" />
        </FormField>
        <FormField name="predecessorId" label="前置里程碑" extra="完成前置里程碑后，再推进当前阶段。">
          <Combobox
            allowClear
            loading={milestoneQuery.isLoading}
            placeholder="无前置阶段"
            options={(milestoneQuery.data ?? []).filter((m) => m.id !== editing?.id).map((m) => ({ value: m.id, label: m.title }))}
          />
        </FormField>
        <FormField name="note" label="说明">
          <Textarea rows={2} maxLength={500} placeholder="这一阶段的范围、验收标准…（可选）" />
        </FormField>
      </WorkspaceForm>
    </WorkspaceDialog>
  );
}

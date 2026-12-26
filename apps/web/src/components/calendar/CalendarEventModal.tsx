import { useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { App, DatePicker, Form, Input, Modal, Popconfirm, Select } from "antd";
import { DeleteOutlined } from "@ant-design/icons";
import dayjs, { type Dayjs } from "dayjs";
import { api } from "../../lib/api";
import { allDay, timeSlot } from "../../lib/calendar";
import { TimeField } from "./TimeField";
import type { CalendarEvent, TimeSlot } from "../../lib/types";
import { ProjectField } from "../project/TaskFormModal";
import { Button } from "../ui";

interface Values {
  title: string;
  kind: CalendarEvent["kind"];
  startDay: Dayjs;
  slot?: TimeSlot | null;
  endDay?: Dayjs | null;
  note?: string;
  projectId?: number | null;
}

export function CalendarEventModal({
  open,
  editing,
  defaultDay,
  defaultSlot,
  onClose,
  onSaved,
}: {
  open: boolean;
  editing: CalendarEvent | null;
  defaultDay?: string | null;
  defaultSlot?: TimeSlot | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm<Values>();
  const startDay = Form.useWatch("startDay", form);

  const endDay = Form.useWatch("endDay", form);
  const singleDay = !endDay || startDay?.isSame(endDay, "day");

  useEffect(() => {
    if (!open) return;
    form.setFieldsValue({
      title: editing?.title ?? "",
      kind: editing?.kind ?? "other",
      slot: editing ? timeSlot(editing) : defaultSlot ?? null,
      startDay: dayjs(editing?.startDay ?? defaultDay ?? dayjs().format("YYYY-MM-DD")),
      endDay: editing?.endDay ? dayjs(editing.endDay) : null,
      note: editing?.note ?? "",
      projectId: editing?.projectId ?? null,
    });
  }, [open, editing?.id, defaultDay, defaultSlot, form]);

  const save = useMutation({
    mutationFn: async (values: Values) => {
      const body = {
        title: values.title.trim(),
        kind: values.kind,
        ...(singleDay && values.slot ? values.slot : allDay),
        startDay: values.startDay.format("YYYY-MM-DD"),
        endDay: values.endDay?.format("YYYY-MM-DD") ?? null,
        note: values.note?.trim() || null,
        projectId: values.projectId ?? null,
      };
      return editing ? api.patch(`/calendar-events/${editing.id}`, body) : api.post("/calendar-events", body);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["calendar-events"] });
      void message.success(editing ? "日历事项已更新" : "日历事项已创建");
      onSaved();
    },
    onError: (error: Error) => void message.error(error.message),
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/calendar-events/${editing?.id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["calendar-events"] });
      void message.success("日历事项已删除");
      onSaved();
    },
    onError: (error: Error) => void message.error(error.message),
  });

  const submit = () => void form.validateFields().then((values) => save.mutate(values)).catch(() => undefined);

  return (
    <Modal
      title={editing ? "编辑日历事项" : "新建日历事项"}
      open={open}
      onCancel={onClose}
      onOk={submit}
      okText={editing ? "保存" : "添加事项"}
      cancelText="取消"
      confirmLoading={save.isPending}
      footer={
        <div style={{ display: "flex", justifyContent: "space-between" }}>
          {editing ? (
            <Popconfirm title="删除这条日历事项？" okText="删除" cancelText="取消" okButtonProps={{ danger: true }} onConfirm={() => remove.mutate()}>
              <Button variant="danger" icon={<DeleteOutlined />}>删除</Button>
            </Popconfirm>
          ) : <span />}
          <div style={{ display: "flex", gap: 8 }}>
            <Button onClick={onClose}>取消</Button>
            <Button variant="primary" onClick={submit} disabled={save.isPending}>{editing ? "保存" : "添加事项"}</Button>
          </div>
        </div>
      }
      destroyOnHidden
    >
      <Form form={form} layout="vertical" preserve={false}>
        <Form.Item name="title" label="事项名称" rules={[{ required: true, whitespace: true, message: "事项名称不能为空" }]}>
          <Input maxLength={200} placeholder="会议、预约、出行…" />
        </Form.Item>
        <div className="grid grid-cols-2 gap-x-3">
          <Form.Item name="kind" label="类型">
            <Select options={[
              { value: "meeting", label: "会议" },
              { value: "appointment", label: "预约" },
              { value: "trip", label: "出行" },
              { value: "other", label: "其他" },
            ]} />
          </Form.Item>
          <Form.Item name="projectId" label="关联项目">
            <ProjectField />
          </Form.Item>
        </div>
        <div className="grid grid-cols-2 gap-x-3">
          <Form.Item name="startDay" label="开始日期" rules={[{ required: true, message: "请选择开始日期" }]}>
            <DatePicker style={{ width: "100%" }} allowClear={false} />
          </Form.Item>
          <Form.Item name="endDay" label="结束日期（可选）">
            <DatePicker style={{ width: "100%" }} disabledDate={(date) => Boolean(startDay && date.isBefore(startDay, "day"))} />
          </Form.Item>
        </div>
        {singleDay ? <Form.Item name="slot" label="时间段"><TimeField /></Form.Item>
          : <p className="cal-help">跨天日程将显示在全天栏。</p>}
        <Form.Item name="note" label="备注">
          <Input.TextArea rows={3} maxLength={2000} placeholder="地点、准备事项或相关说明" />
        </Form.Item>
      </Form>
    </Modal>
  );
}

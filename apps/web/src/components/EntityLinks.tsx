import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Modal, Select } from "antd";
import { LinkOutlined, PlusOutlined, CloseOutlined } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import type { EntityLink as EntityLinkRow, EntityType } from "../lib/types";
import { Button, Chip } from "./ui";

const TYPES: { value: EntityType; label: string }[] = [
  { value: "project", label: "项目" },
  { value: "task", label: "任务" },
  { value: "goal", label: "目标" },
  { value: "note", label: "笔记" },
  { value: "contact", label: "联系人" },
];

interface LinkOption { id: number; title: string; subtitle: string | null; route: string }

/** 所有关联对象都提供同一套查看、创建、解除和跨模块跳转入口。 */
export function EntityLinks({ sourceType, sourceId }: { sourceType: EntityType; sourceId: number }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [targetType, setTargetType] = useState<EntityType>(sourceType === "task" ? "task" : "project");
  const [targetId, setTargetId] = useState<number>();
  const [relation, setRelation] = useState<"related" | "blocks">("related");

  const links = useQuery({
    queryKey: ["entity-links", sourceType, sourceId],
    queryFn: () => api.get<EntityLinkRow[]>(`/links?type=${sourceType}&id=${sourceId}`),
    enabled: expanded,
  });
  const options = useQuery({
    queryKey: ["entity-link-options", targetType],
    queryFn: () => api.get<LinkOption[]>(`/links/options/${targetType}`),
    enabled: modalOpen,
  });
  const add = useMutation({
    mutationFn: () => api.post("/links", { sourceType, sourceId, targetType, targetId, relation }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["entity-links", sourceType, sourceId] });
      void qc.invalidateQueries({ queryKey: ["entity-links"] });
      setTargetId(undefined);
      setRelation("related");
      setModalOpen(false);
      void message.success(relation === "blocks" ? "已添加阻塞关系" : "已添加关联");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/links/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["entity-links", sourceType, sourceId] });
      void qc.invalidateQueries({ queryKey: ["entity-links"] });
    },
    onError: (e: Error) => void message.error(e.message),
  });

  const close = () => {
    setModalOpen(false);
    setTargetId(undefined);
  };

  return (
    <div onClick={(event) => event.stopPropagation()} style={{ marginTop: 10 }}>
      <Button size="sm" variant="ghost" onClick={() => setExpanded((value) => !value)} icon={<LinkOutlined />}>
        关联内容
      </Button>
      {expanded && (
        <div style={{ marginTop: 8, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          {links.isLoading && <span className="card-meta">读取关联…</span>}
          {(links.data ?? []).map((link) => {
            const label = link.relation === "blocks"
              ? link.direction === "outgoing" ? `阻塞 · ${link.title}` : `被阻塞 · ${link.title}`
              : `${TYPES.find((item) => item.value === link.type)?.label ?? "关联"} · ${link.title}`;
            return (
              <span key={link.id} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <button
                  type="button"
                  className="chip"
                  title={link.subtitle ?? undefined}
                  onClick={() => navigate(link.route)}
                  style={{ cursor: "pointer" }}
                >
                  {label} →
                </button>
                <button
                  type="button"
                  aria-label={`解除关联：${link.title}`}
                  onClick={() => remove.mutate(link.id)}
                  style={{ border: 0, background: "transparent", color: "var(--text-4)", cursor: "pointer", padding: 2 }}
                >
                  <CloseOutlined style={{ fontSize: 10 }} />
                </button>
              </span>
            );
          })}
          {!links.isLoading && (links.data?.length ?? 0) === 0 && <Chip>尚无关联</Chip>}
          <Button size="sm" variant="ghost" onClick={() => setModalOpen(true)} icon={<PlusOutlined />}>添加</Button>
        </div>
      )}

      <Modal
        title="关联到其他模块"
        open={modalOpen}
        onCancel={close}
        onOk={() => add.mutate()}
        okText="建立关联"
        cancelText="取消"
        okButtonProps={{ disabled: targetId == null }}
        confirmLoading={add.isPending}
      >
        <div style={{ display: "grid", gap: 12 }}>
          <Select
            value={targetType}
            onChange={(value: EntityType) => { setTargetType(value); setTargetId(undefined); setRelation("related"); }}
            options={TYPES.map((item) => ({ value: item.value, label: item.label }))}
          />
          <Select
            showSearch
            optionFilterProp="label"
            placeholder="搜索要关联的内容"
            value={targetId}
            onChange={setTargetId}
            loading={options.isLoading}
            options={(options.data ?? []).map((item) => ({ value: item.id, label: item.subtitle ? `${item.title} · ${item.subtitle}` : item.title }))}
          />
          {sourceType === "task" && targetType === "task" && (
            <Select
              value={relation}
              onChange={setRelation}
              options={[{ value: "related", label: "相关任务" }, { value: "blocks", label: "此任务阻塞目标任务" }]}
            />
          )}
        </div>
      </Modal>
    </div>
  );
}

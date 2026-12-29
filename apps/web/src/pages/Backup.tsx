import {Link} from "react-router-dom";
import { Recycle } from "../components/planning/Recycle";
import { QueryError } from "../components/ui/query-error";
import { useFeedback, ConfirmAction, WorkspaceDialog } from "@/components/ui/overlays";
import { TextInput, Switch, NumberInput, FilePicker } from "@/components/ui/fields";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LucideCloudDownload, LucideCloudUpload, LucideSave, LucideZap } from "lucide-react";
import dayjs from "dayjs";
import { api } from "../lib/api";
import type { BackupSetting } from "../lib/types";
import { Button, Chip, EmptyState, KV, Loading, Panel } from "../components/ui";
import { PageHead } from "../components/layout/PageHead";

interface BackupFile {
  checksum?: string;
  schemaVersion?: number;
  exportedAt?: string;
  data?: Record<string, unknown[]>;
}

type RestoreInput = { checksum?: string; mode: "merge" | "replace"; data: unknown };
type Preview = {
  token: string;
  inserted: number;
  current: number;
  unchanged: number;
  remapped: number;
  detached: number;
  changes: Array<{ table: string; from: number; to: number; label: string }>;
};

export function BackupPage() {
  const { message } = useFeedback();
  const qc = useQueryClient();
  const [dir, setDir] = useState<string | null>(null);
  const [keepCount, setKeepCount] = useState<number | null>(null);

  const setting = useQuery({
    queryKey: ["backup-setting"],
    queryFn: () => api.get<BackupSetting>("/backup/setting"),
  });

  const loaded = setting.data;
  const dirValue = dir ?? loaded?.dir ?? "";
  const keepValue = keepCount ?? loaded?.keepCount ?? 14;

  const save = useMutation({
    mutationFn: (body: Partial<BackupSetting>) => api.post<BackupSetting>("/backup/setting", body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["backup-setting"] });
      void message.success("备份设置已保存");
    },
    onError: (e: Error) => void message.error(e.message),
  });

  const runNow = useMutation({
    mutationFn: () => api.post<{ ok: boolean; filePath?: string; error?: string }>("/backup/run"),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["backup-setting"] });
      if (r.ok) void message.success(`已备份到 ${r.filePath}`);
      else void message.error(r.error ?? "备份失败");
    },
    onError: (e: Error) => void message.error(e.message),
  });

  const [pending, setPending] = useState<{ input: RestoreInput; plan: Preview; file: string } | null>(null);
  const [safety, setSafety] = useState("");
  const inspect = useMutation({
    mutationFn: async ({ file, mode }: { file: File; mode: RestoreInput["mode"] }) => {
      const text = await file.text();
      let parsed: BackupFile;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error("请使用有效的 JSON 备份");
      }
      if (!parsed?.data || (parsed.schemaVersion ?? 0) > 5) throw new Error("备份缺少数据或版本过新");
      const input = { mode, data: parsed.data, checksum: parsed.checksum };
      const plan = await api.post<Preview>("/backup/preview", input);
      return { plan, input, file: file.name };
    },
    onSuccess: setPending,
    onError: (e: Error) => void message.error(e.message),
  });
  const restore = useMutation({
    mutationFn: (body: RestoreInput & { token: string }) =>
      api.post<{ inserted: number; safetyFile?: string }>("/backup/restore", body),
    onSuccess: (r) => {
      setPending(null);
      if (r.safetyFile) setSafety(r.safetyFile);
      void qc.invalidateQueries();
      void message.success(`已恢复 ${r.inserted} 条记录`);
    },
    onError: (e: Error) => void message.error(e.message),
  });

  const downloadExport = async () => {
    try {
      const payload = await api.get<BackupFile>("/backup/export");
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `lifeos-backup-${dayjs().format("YYYYMMDD-HHmmss")}.json`;
      a.click();
      URL.revokeObjectURL(url);
      void message.success("已导出下载");
    } catch (e) {
      void message.error(e instanceof Error ? e.message : "导出失败");
    }
  };

  const handleRestoreFile = (file: File, mode: RestoreInput["mode"]) => inspect.mutate({ file, mode });
  const busy = inspect.isPending || restore.isPending;
  if (setting.isError && !setting.data) return <QueryError retry={() => setting.refetch()} />;
  if (setting.isLoading) return <Loading label="读取备份设置…" />;
  const s = setting.data;

  return (
    <div>
      <PageHead title="数据备份" actions={<Button asChild><Link to="/settings-history">浏览器配置与恢复</Link></Button>} />
      <Recycle />
      {inspect.isPending && <Loading label="正在核对备份，尚未写入…" />}
      {safety && (
        <p className="break-all" role="status">
          替换前安全副本保存在服务器 {safety}。请妥善保管，自动清理不会删除此文件。
        </p>
      )}
      {pending && (
        <WorkspaceDialog
          open
          title={pending.input.mode === "replace" ? "核对整库替换" : "核对合并内容"}
          onCancel={() => {
            if (!restore.isPending) setPending(null);
          }}
          onOk={() => restore.mutate({ ...pending.input, token: pending.plan.token })}
          okButtonProps={{ danger: pending.input.mode === "replace", disabled: !pending.plan.inserted }}
          confirmLoading={restore.isPending}
          okText={pending.input.mode === "replace" ? "保存副本并替换" : "确认合并"}
        >
          <div className="desk-stack">
            <b className="break-all">{pending.file}</b>
            <small>{pending.input.checksum ? "文件内容校验通过" : "文件未附校验值，请确认备份来源和内容"}</small>
            <p>
              当前 {pending.plan.current} 条 · 将写入 {pending.plan.inserted} 条 · 已存在 {pending.plan.unchanged}{" "}
              条
            </p>
            {pending.input.mode === "replace" && (
              <p>
                将替换全部业务记录并清空临时回收站。写入前会将当前非空库导出到服务器数据库旁的 before-restore
                目录，副本保存失败将停止替换。
              </p>
            )}
            {pending.plan.detached > 0 && <strong>缺少 {pending.plan.detached} 处可选关联，导入后将留空。</strong>}
            {pending.plan.remapped > 0 && (
              <>
                <p>
                  同编号内容不同，保留原记录并分配 {pending.plan.remapped} 个新编号。相关引用同步调整。最多显示 30
                  项。
                </p>
                <ul className="max-h-48 overflow-auto">
                  {pending.plan.changes.map((c) => (
                    <li className="break-all" key={c.table + c.from}>
                      {c.table} #{c.from} → #{c.to}　{c.label}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {!pending.plan.inserted && <p>没有需要导入的新记录。</p>}
          </div>
        </WorkspaceDialog>
      )}

      <div className="cols cols--equal">
        <Panel no="01" title="手动备份">
          <div className="panel-body-pad">
            <p style={{ fontSize: "var(--fs-base)", color: "var(--text-2)", margin: 0, lineHeight: 1.7 }}>
              导出的是全量
              JSON 包含现有数据及旧模块历史，可在兼容版本恢复。
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 16 }}>
              <Button variant="primary" onClick={() => void downloadExport()} icon={<LucideCloudDownload />}>
                导出并下载
              </Button>
              <FilePicker
                accept="application/json,.json"
                beforeUpload={(file) => {
                  handleRestoreFile(file as unknown as File, "merge");
                  return false;
                }}
              >
                <Button disabled={busy} variant="ghost" icon={<LucideCloudUpload />}>
                  从文件恢复（合并）
                </Button>
              </FilePicker>
              <ConfirmAction
                title="用备份完全替换现有数据？"
                description="先选择文件并核对记录，最后确认时才会替换。"
                okText="确认替换"
                cancelText="取消"
                okButtonProps={{ danger: true }}
                onConfirm={() => {
                  const input = document.createElement("input");
                  input.type = "file";
                  input.accept = "application/json,.json";
                  input.onchange = () => {
                    const f = input.files?.[0];
                    if (f) handleRestoreFile(f, "replace");
                  };
                  input.click();
                }}
              >
                <Button disabled={busy} variant="danger" icon={<LucideCloudUpload />}>
                  从文件恢复（替换）
                </Button>
              </ConfirmAction>
            </div>
          </div>
        </Panel>

        <Panel no="02" title="自动备份">
          <div className="panel-body-pad">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <span style={{ fontSize: "var(--fs-base)", color: "var(--text-2)" }}>每天自动写一份到指定目录</span>
              <Switch
                checked={s?.enabled ?? false}
                onChange={(checked) => save.mutate({ enabled: checked })}
                checkedChildren="已开启"
                unCheckedChildren="已关闭"
              />
            </div>
            <p style={{ fontSize: "var(--fs-xs)", color: "var(--text-3)", margin: "8px 0 0", lineHeight: 1.7 }}>
              建议放 iCloud Drive 或 NAS 同步目录，只保留最近若干份。
            </p>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 130px", gap: 10, marginTop: 14 }}>
              <div>
                <label className="field-k" style={{ display: "block", marginBottom: 5 }}>
                  备份目录（绝对路径）
                </label>
                <TextInput
                  placeholder="/Users/你/LifeOS-backups"
                  value={dirValue}
                  onChange={(e) => setDir(e.target.value)}
                />
              </div>
              <div>
                <label className="field-k" style={{ display: "block", marginBottom: 5 }}>
                  保留份数
                </label>
                <NumberInput
                  min={1}
                  max={365}
                  style={{ width: "100%" }}
                  value={keepValue}
                  onChange={(v) => setKeepCount(typeof v === "number" ? v : null)}
                />
              </div>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 14 }}>
              <Button
                variant="ghost"
                onClick={() => save.mutate({ dir: dirValue.trim() || null, keepCount: keepValue })}
                disabled={save.isPending}
                icon={<LucideSave />}
              >
                保存设置
              </Button>
              <Button
                variant="ghost"
                onClick={() => runNow.mutate()}
                disabled={!dirValue.trim() || runNow.isPending}
                icon={<LucideZap />}
              >
                立即备份一次
              </Button>
            </div>

            <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
              {!s?.dir ? (
                <EmptyState code="NOT CONFIGURED">还没有配置备份目录</EmptyState>
              ) : (
                <>
                  <KV k="最近备份">
                    <span style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      {s.lastRunAt ? dayjs(s.lastRunAt).format("YYYY-MM-DD HH:mm") : "尚未执行"}
                      {s.lastRunAt && <Chip tone="green">已备份</Chip>}
                    </span>
                  </KV>
                  {s.lastFilePath && <KV k="文件">{s.lastFilePath}</KV>}
                  {s.lastError && (
                    <KV k="上次失败">
                      <span style={{ color: "var(--red)" }}>{s.lastError}</span>
                    </KV>
                  )}
                </>
              )}
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
}

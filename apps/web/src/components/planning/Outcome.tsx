import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { Button, Loading } from "../ui";
import { WorkspaceDialog } from "../ui/overlays";
import { Textarea } from "../ui/fields";
import { QueryError } from "../ui/query-error";

const labels = {
  plan: "成功标准",
  work: "作品",
  feedback: "反馈",
  obstacle: "卡点",
  resolution: "解决办法",
  confirm: "达成确认",
};
type Entry = {
  id: number;
  kind: keyof typeof labels;
  body: string;
  version: number;
  resolved?: boolean;
  createdAt: string;
  updatedAt: string;
};
type Props = {
  id: number;
  title: string;
  active: boolean;
  done?: boolean;
  projects?: { id: number; name: string }[];
};
export function Outcome({ id, title, active, done, projects }: Props) {
  const [open, show] = useState(false);
  const [kind, choose] = useState("work");
  const [text, write] = useState("");
  const [proof, select] = useState<Entry>();
  const [project, assign] = useState(0);
  const qc = useQueryClient();
  const url = "/goals/" + id + "/outcome";
  const history = useQuery({
    queryKey: ["outcome", id],
    queryFn: () => api.get<Entry[]>(url),
    enabled: open,
    staleTime: 0,
  });
  const rows = history.data ?? [];
  const standard = rows.find((r) => r.kind === "plan");
  const proofs = rows.filter((r) => r.kind === "work" || r.kind === "feedback");

  const blockers = rows.filter((r) => r.kind === "obstacle" && !r.resolved);
  const canRecord = active || (!!done && blockers.length > 0);
  const recordKind = active ? kind : "resolution";
  const resolving = recordKind === "resolution";
  const options = resolving ? blockers : proofs;
  const selected = options.find((r) => r.id === proof?.id && r.updatedAt === proof.updatedAt);
  const confirming = recordKind === "confirm";
  const needsSelection = confirming || resolving;
  const save = useMutation({
    mutationFn: () =>
      api.post(url, {
        kind: recordKind,
        text,
        version: rows[0]?.version,
        proofId: needsSelection ? selected?.id : undefined,
        proofVersion: needsSelection ? selected?.updatedAt : undefined,
        projectId: project || undefined,
      }),
    onSuccess: async () => {
      write("");
      select(undefined);
      choose("work");
      show(false);
      toast.success(confirming ? "已确认达成，判断和依据已存档" : "记录已保存，可在周期复盘中回看");
      await Promise.all(
        ["task-learning", "goals", "outcome", "overview", "reports", "notes", "entity-links", "wiki", "note-tags"].map((key) =>
          qc.invalidateQueries({ queryKey: [key] }),
        ),
      );
    },
    onError: (e: Error) => {
      toast.error(e.message);
      select(undefined);
      void history.refetch();
    },
  });
  return (
    <>
      <Button size="sm" onClick={() => show(true)}>
        {active ? "记录与核验" : "查看成果"}
      </Button>
      <WorkspaceDialog
        open={open}
        title={title}
        onCancel={() => show(false)}
        onOk={() => (canRecord ? save.mutate() : show(false))}
        confirmLoading={save.isPending}
        okText={!canRecord ? "关闭" : confirming ? "确认达成" : "保存记录"}
        okButtonProps={{
          disabled:
            canRecord &&
            (!standard || history.isFetching || history.isError || !text.trim() || (needsSelection && !selected)),
        }}
      >
        {history.isError ? (
          <QueryError retry={history.refetch} />
        ) : !history.data ? (
          <Loading label="正在读取成果记录" />
        ) : (
          <div className="desk-stack plan-form">
            <div className="whitespace-pre-wrap break-words text-sm">
              {standard?.body.replaceAll("\n\n", "\n")}
            </div>
            {canRecord && (
              <fieldset className="desk-stack min-w-0" disabled={save.isPending}>
                <label>
                  记录类型
                  <select
                    aria-label="记录类型"
                    value={recordKind}
                    onChange={(e) => {
                      choose(e.target.value);
                      select(undefined);
                    }}
                  >
                    {active && (
                      <>
                        <option value="work">作品或链接</option>
                        <option value="feedback">真实反馈</option>
                        <option value="obstacle">遇到的卡点</option>
                      </>
                    )}
                    {(blockers.length > 0 || resolving) && (
                      <option value="resolution">解决卡点（{blockers.length}）</option>
                    )}
                    {active && (
                      <option value="confirm" disabled={!proofs.length}>
                        核对后确认达成
                      </option>
                    )}
                  </select>
                </label>
                {active && !proofs.length && <small>先留下作品或反馈，再对照标准确认达成。</small>}
                {needsSelection && (
                  <>
                    <select
                      aria-label={resolving ? "待处理卡点" : "确认依据"}
                      value={selected?.id ?? 0}
                      onChange={(e) => select(options.find((r) => r.id === Number(e.target.value)))}
                    >
                      <option value={0}>{resolving ? "选择要解决的卡点" : "选择一条作品或反馈"}</option>
                      {options.map((r) => (
                        <option key={r.id} value={r.id}>
                          {labels[r.kind]} · {r.body.slice(0, 60)}
                        </option>
                      ))}
                    </select>
                    {selected && <p className="whitespace-pre-wrap break-all">{selected.body}</p>}
                  </>
                )}
                {!!projects?.length && (
                  <select
                    aria-label="存入项目资料"
                    value={project}
                    onChange={(e) => assign(Number(e.target.value))}
                  >
                    <option value={0}>仅存入目标记录</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        同时存入 · {p.name}
                      </option>
                    ))}
                  </select>
                )}
                <Textarea
                  aria-label="成果内容"
                  value={text}
                  onChange={(e) => write(e.target.value)}
                  rows={3}
                  maxLength={2000}
                  placeholder={
                    confirming
                      ? "哪条证据说明你已经达到标准？"
                      : resolving
                        ? "哪种方法解决了问题？下次怎么做？"
                        : kind === "obstacle"
                          ? "在哪里卡住了？下次想换什么做法？"
                          : "记录实际产出、链接或收到的反馈"
                  }
                />
              </fieldset>
            )}
            {rows.length > 1 && (
              <div className="max-h-48 overflow-auto">
                {rows
                  .filter((r) => r.kind !== "plan")
                  .map((r) => (
                    <details key={r.id}>
                      <summary className="cursor-pointer break-all">
                        {r.kind === "obstacle" && r.resolved ? "已解决" : labels[r.kind]} ·{" "}
                        {new Date(r.createdAt).toLocaleDateString()} · {r.body.slice(0, 34)}
                      </summary>
                      <p className="whitespace-pre-wrap break-all">{r.body}</p>
                      <Link to={"/notes?note=" + r.id}>查看原始笔记 →</Link>
                    </details>
                  ))}
              </div>
            )}
          </div>
        )}
      </WorkspaceDialog>
    </>
  );
}

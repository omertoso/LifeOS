import { AnnualDirection } from "./AnnualDirection";
import dayjs from "dayjs";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { WeeklyReport, Project } from "../../lib/types";
import { api } from "../../lib/api";
import { Button } from "../ui";
import { ConfirmAction, WorkspaceDialog } from "../ui/overlays";
import { TextInput } from "../ui/fields";
import { reportBody, type ReportSection } from "@lifeos/shared";
import { exportNote } from "../../lib/markdown";
export function ReviewActions({
  report: r,
  sections,
  text,
  write,
  saving,
}: {
  report: WeeklyReport;
  sections: ReportSection[];
  text: string;
  write: (value: string) => void;
  saving: boolean;
}) {
  const [open, show] = useState(false),
    [title, set] = useState(""),
    [project, select] = useState(""),
    [due, choose] = useState("");
  const [annualLine, bindAnnual] = useState("");
  const nextYear = String(Number(r.periodKey) + 1);
  const earliest = [nextYear + "-01-01", dayjs().format("YYYY-MM-DD")].sort()[1]!;
  const latest = nextYear + "-12-31";
  const lines = text.split("\n");
  const choices = lines.map((line, index) => ({ line: line.trim(), index })).filter((item) => item.line);
  const [selected, pick] = useState(-1);
  const decision = annualLine || lines[selected]?.trim().replace(/^【暂缓】\s*/, "") || title.trim();
  const qc = useQueryClient();
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () => api.get<Project[]>("/projects"),
    enabled: open,
  });
  const action = useMutation({
    mutationFn: () =>
      api.post<{ id: number; created: boolean }>("/reports/action", {
        title,
        decision,
        kind: r.kind,
        periodKey: r.periodKey,
        projectId: Number(project) || undefined,
        dueDay: due || undefined,
        nextYearAction: annualLine ? true : undefined,
      }),
    onSuccess: (result) => {
      show(false);
      if (annualLine) { choose(""); select(""); }
      bindAnnual("");
      set("");
      void qc.invalidateQueries();
      toast.success(result.created ? "行动已加入待办" : "这条决定已有行动，已保留原任务");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const chooseStep = useMutation({
    mutationFn: ({ project, taskId, expected }: { project: number; taskId: number; expected: number | null }) =>
      api.post("/projects/" + project + "/next-task", { taskId, expected }),
    onSuccess: () => toast.success("已设为项目下一步"),
    onError: (error: Error) => toast.error(error.message),
    onSettled: async () => {
      await Promise.all(
        ["reports", "overview", "project-detail", "projects"].map((k) => qc.invalidateQueries({ queryKey: [k] })),
      );
    },
  });
  const changed = !!annualLine && !choices.some((c) => c.line === annualLine);
  const invalid =
    !title.trim() ||
    decision.length > 1900 ||
    saving ||
    changed ||
    (!!annualLine &&
      (due < earliest ||
        due > latest ||
        (!!project &&
          !projects.data?.some(
            (p) => p.id === Number(project) && (p.status === "active" || p.status === "idea"),
          ))));
  const download = () => {
    const body = "# " + r.periodKey + " 复盘\n\n" + reportBody(r, text, sections);
    exportNote({
      id: r.reflection?.id ?? 0,
      title: r.periodKey + " 复盘",
      body,
      tags: "成长复盘",
      updatedAt: new Date().toISOString(),
    });
  };
  return (
    <div className="desk-tools">
      <Button
        size="sm"
        onClick={() => {
          bindAnnual("");
          if (annualLine) {
            choose("");
            select("");
          }
          const choice = choices.at(-1);
          pick(choice?.index ?? -1);
          set(choice?.line.replace(/^【暂缓】\s*/, "").slice(0, 200) ?? "");
          show(true);
        }}
      >
        转为行动
      </Button>
      <Button size="sm" onClick={download}>
        导出复盘
      </Button>
      {r.kind === "yearly" && (
        <AnnualDirection
          year={r.periodKey}
          text={text}
          write={write}
          disabled={saving || action.isPending}
          plan={(line) => {
            bindAnnual(line);
            pick(-1);
            set("");
            choose("");
            select("");
            show(true);
          }}
        />
      )}
      {r.actions?.map((t) => {
        const project = t.project;
        const selected = t.next?.id === t.id;
        const canChoose = project && ["active", "idea"].includes(project.status) && !t.doneAt;
        const choose = () =>
          project &&
          chooseStep.mutate({
            project: project.id,
            taskId: t.id,
            expected: t.next?.id ?? null,
          });
        const trigger = (
          <Button
            size="sm"
            disabled={chooseStep.isPending}
            ariaLabel={"设为项目下一步 " + t.title}
            onClick={t.next ? undefined : choose}
          >
            设为下一步
          </Button>
        );
        return (
          <div key={t.id} className="desk-tools min-w-0 w-full break-all">
            <Link to={"/tasks?focusTask=" + t.id}>
              {t.doneAt ? "✓ " : ""}
              {t.title} {action.data?.id === t.id ? <span>查看行动 →</span> : "→"}
            </Link>
            {project && <Link to={"/projects/" + project.id}>{project.name} ↗</Link>}
            {canChoose &&
              (selected ? (
                <Link to="/">今日 · 项目下一步 →</Link>
              ) : t.next ? (
                <ConfirmAction
                  key={project.id + "-" + t.next.id}
                  title={"更换「" + project.name + "」的下一步？"}
                  description={"将「" + t.next.title + "」换成「" + t.title + "」，原任务保留。"}
                  okText="确认更换"
                  onConfirm={choose}
                >
                  {trigger}
                </ConfirmAction>
              ) : (
                trigger
              ))}
          </div>
        );
      })}
      <WorkspaceDialog
        open={open}
        title={annualLine ? nextYear + " 年 · 安排第一步" : "复盘转行动"}
        onCancel={() => show(false)}
        confirmLoading={action.isPending}
        okText="创建待办"
        onOk={() => {
          if (!invalid && !action.isPending) action.mutate();
        }}
        okButtonProps={{ disabled: invalid }}
      >
        <div className="desk-stack plan-form">
          {annualLine && (
            <>
              <p className="break-all">{annualLine}</p>
              <small>请写下第一步，选择 {nextYear} 年的日期。同一决定只创建一次，待办备注会保留所选依据。</small>
              {changed && <small role="alert">原决定已变化，请返回复盘重新选择。</small>}
            </>
          )}
          {!annualLine && !!choices.length && (
            <>
              <select
                value={selected}
                aria-label="复盘决定"
                onChange={(e) => {
                  const i = Number(e.target.value);
                  pick(i);
                  set(
                    lines[i]
                      ?.trim()
                      .replace(/^【暂缓】\s*/, "")
                      .slice(0, 200) ?? "",
                  );
                }}
              >
                {choices.map(({ line, index }) => (
                  <option key={index} value={index}>
                    {line.slice(0, 100)}
                  </option>
                ))}
                <option value={-1}>另写一条行动</option>
              </select>
              {selected >= 0 && (
                <div className="desk-tools">
                  <small>
                    {decision.length > 1900
                      ? "原文过长，请选较短的决定或另写行动"
                      : "同一周期、相同决定只创建一次"}
                  </small>
                  <Button
                    size="sm"
                    disabled={saving || action.isPending}
                    onClick={() => {
                      const line = lines[selected]!;
                      const updated = lines.slice();
                      updated[selected] = line.trimStart().startsWith("【暂缓】")
                        ? line.replace("【暂缓】", "")
                        : "【暂缓】" + line;
                      if (updated.join("\n").length > 20000) {
                        toast.error("复盘最多 20000 字");
                        return;
                      }
                      write(updated.join("\n"));
                      show(false);
                      toast.success("草稿已更新，保存复盘后同步");
                    }}
                  >
                    {lines[selected]?.trimStart().startsWith("【暂缓】") ? "取消暂缓" : "标记暂缓"}
                  </Button>
                </div>
              )}
            </>
          )}
          <TextInput
            aria-label="行动内容"
            autoFocus
            value={title}
            onChange={(e) => set(e.target.value)}
            maxLength={200}
          />
          <select aria-label="行动项目" value={project} onChange={(e) => select(e.target.value)}>
            <option value="">{annualLine ? "独立任务" : "收集箱"}</option>
            {projects.data
              ?.filter((p) => !annualLine || p.status === "active" || p.status === "idea")
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
          <input
            type="date"
            aria-label="行动日期"
            min={annualLine ? earliest : undefined}
            max={annualLine ? latest : undefined}
            value={due}
            onChange={(e) => choose(e.target.value)}
          />
        </div>
      </WorkspaceDialog>
    </div>
  );
}

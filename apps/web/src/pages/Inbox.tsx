import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Archive, ExternalLink, Play } from "lucide-react";
import { api } from "../lib/api";
import type { Note, Task } from "../lib/types";
import { PageHead } from "../components/layout/PageHead";
import { Panel, Button, Loading, EmptyState } from "../components/ui";
import { Checkbox } from "../components/ui/fields";
import { Combobox } from "../components/ui/combobox";
import { QueryError } from "../components/ui/query-error";
import { useProjects } from "../components/workbench/dialogs";
import { useDesk } from "../components/workbench/context";
export function InboxPage() {
  const qc = useQueryClient(),
    { capture, focus } = useDesk(),
    projects = useProjects();
  const [project, setProject] = useState<number>();
  const [ids, set] = useState<number[]>([]);
  const { data, isError, refetch } = useQuery({
    queryKey: ["tasks", "inbox"],
    queryFn: async () => {
      const [notes, tasks] = await Promise.all([
        api.get<Note[]>("/notes?view=inbox"),
        api.get<Task[]>("/tasks?projectId=none&view=open"),
      ]);
      return {
        notes: notes.filter((n) => !n.reportKey),
        tasks: tasks.filter((t) => !t.parentId && !t.projectId && !t.doneAt),
      };
    },
  });
  const move = useMutation({
    mutationFn: async (input: { action: "archive" | "task"; ids: number[] } | { task: number }) =>
      "task" in input
        ? api.patch("/tasks/" + input.task, { projectId: project })
        : api.post("/workbench/organize", { ...input, projectId: project }),
    onSuccess: (_, input) => {
      set([]);
      void qc.invalidateQueries();
      toast.success(
        "task" in input
          ? "已归入项目"
          : input.action === "task"
            ? "已转为任务，原文保留在笔记"
            : "已归档至笔记",
      );
    },
    onError: (e: Error) => {
      toast.error(e.message);
      set([]);
      void refetch();
    },
  });
  return (
    <div>
      <PageHead
        title="收集箱"
        actions={
          <Button variant="primary" onClick={capture}>
            快速收集
          </Button>
        }
      />
      <div className="desk-recent my-3">
        <small>笔记</small>
        {["链接", "决策", "专注记录"].map((tag) => (
          <Link key={tag} to={"/notes?tag=" + tag}>
            {tag}
          </Link>
        ))}
      </div>
      <div className="desk-tools my-4">
        <Combobox
          aria-label="整理到项目"
          showSearch
          allowClear
          placeholder="选择归属项目"
          options={projects}
          value={project}
          onChange={setProject}
        />
        {ids.length > 0 && (
          <>
            <span>已选 {ids.length}</span>
            <Button disabled={move.isPending} onClick={() => move.mutate({ action: "task", ids })}>
              批量转任务
            </Button>
            <Button disabled={move.isPending} onClick={() => move.mutate({ action: "archive", ids })}>
              批量归档
            </Button>
            <Button onClick={() => set([])}>取消选择</Button>
          </>
        )}
      </div>
      {isError ? (
        <QueryError retry={refetch} />
      ) : !data ? (
        <Loading />
      ) : (
        <div className="desk-stack">
          <Panel title="待整理" count={data.notes.length}>
            {!data.notes.length && <EmptyState>想法和链接会放在这里</EmptyState>}
            {data.notes.map((n) => (
              <div key={n.id} className="desk-entry">
                <Checkbox
                  aria-label={"选择 " + n.title}
                  checked={ids.includes(n.id)}
                  onChange={(e) =>
                    e.target.checked
                      ? ids.length >= 50
                        ? toast.info("一次最多整理 50 条")
                        : set([...ids, n.id])
                      : set(ids.filter((id) => id !== n.id))
                  }
                />
                <Link className="truncate flex-1" to={"/notes?note=" + n.id}>
                  {n.title}
                </Link>
                {/^https?:\/\/\S+$/i.test(n.body) && (
                  <a href={n.body} target="_blank" rel="noreferrer" aria-label="打开链接">
                    <ExternalLink />
                  </a>
                )}
                <Button
                  size="sm"
                  disabled={move.isPending}
                  onClick={() => move.mutate({ action: "task", ids: [n.id] })}
                >
                  转任务
                </Button>
                <Button
                  size="sm"
                  variant="icon"
                  ariaLabel="归档"
                  disabled={move.isPending}
                  icon={<Archive />}
                  onClick={() => move.mutate({ action: "archive", ids: [n.id] })}
                />
              </div>
            ))}
          </Panel>
          <Panel title="未归属任务" count={data.tasks.length}>
            {!data.tasks.length && <EmptyState>没有待分配任务</EmptyState>}
            {data.tasks.map((t) => (
              <div key={t.id} className="desk-entry">
                <Link className="truncate flex-1" to={"/tasks?focusTask=" + t.id}>
                  {t.title}
                </Link>
                <Button size="sm" icon={<Play />} onClick={() => focus(t.id)}>
                  专注
                </Button>
                <Button
                  size="sm"
                  disabled={!project || move.isPending}
                  onClick={() => move.mutate({ task: t.id })}
                >
                  归入项目
                </Button>
              </div>
            ))}
          </Panel>
        </div>
      )}
    </div>
  );
}

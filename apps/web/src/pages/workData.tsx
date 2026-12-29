import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "../lib/api";
import { readLocal, writeLocal } from "../lib/local";
import type { Goal, Project, Note } from "../lib/types";
import { Loading } from "../components/ui";
import { QueryError } from "../components/ui/query-error";
import { PageHead } from "../components/layout/PageHead";
import type { CapacityArea } from "../components/planning/WeekCapacity";

export type Entry = {
  id: number;
  title: string;
  body: string;
  kind: string;
  day: string;
  tags: string | null;
  projects: number[];
  goal?: number;
  resolved: boolean;
};
type Session = {
  id: number;
  day: string;
  seconds: number;
  projects: number[];
  task: number | null;
  learning: boolean;
};
type Task = {
  id: number;
  title: string;
  projectId: number | null;
  dueDay: string | null;
  startMinute: number | null;
  endMinute: number | null;
  doneAt: string | null;
  blocked: boolean;
};
type Summary = {
  today: string;
  monday: string;
  sunday: string;
  events: Entry[];
  sessions: Session[];
  tasks: Task[];
  actions: (Task & {priority:string;stage:string})[];
  sleep: { day: string; sleepMinutes: number }[];
  areas: { id: number; title: string; goals: number[]; projects: number[] }[];
};
export type WorkData = Summary & {
  goals: Goal[];
  projects: Project[];
  links: { goal: number; project: number }[];
};
export function Workspace({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children: (data: WorkData) => ReactNode;
}) {
  const overview = useQuery({
    queryKey: ["notes", "work-insights"],
    queryFn: () => api.get<Summary>("/planning/insights"),
    staleTime: 0,
  });
  const goals = useQuery({ queryKey: ["goals"], queryFn: () => api.get<Goal[]>("/goals") });
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<Project[]>("/projects") });
  const links = useQuery({
    queryKey: ["entity-links", "contributions"],
    queryFn: () => api.get<WorkData["links"]>("/planning/goals"),
  });
  const failed = [overview, goals, projects, links].find((q) => q.isError);
  return (
    <>
      <PageHead title={title} actions={actions} />
      <div className="flow">
        {failed ? (
          <QueryError retry={() => void failed.refetch()} />
        ) : overview.data && projects.data && goals.data && links.data ? (
          children({ ...overview.data, projects: projects.data, goals: goals.data, links: links.data })
        ) : (
          <Loading />
        )}
      </div>
    </>
  );
}
export function useAreas() {
  return useQuery({ queryKey: ["notes", "areas"], queryFn: () => api.get<CapacityArea[]>("/workbench/areas") });
}
export function useSetting<T>(key: string, initial: T) {
  const [value, set] = useState(() => readLocal(key, initial));
  return [
    value,
    (next: T) => {
      writeLocal(key, next);
      set(next);
    },
  ] as const;
}
export function useRecord(saved: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      kind,
      title,
      body,
      labels = [],
      projectId,
    }: {
      kind: string;
      title: string;
      body: string;
      labels?: string[];
      projectId?: number;
    }) =>
      api.post<Note>("/notes", {
        title,
        body,
        inbox: false,
        projectId,
        tags: ["工作台/" + kind, ...labels].join(","),
      }),
    onSuccess: async () => {
      saved();
      toast.success("已保存");
      await Promise.all(
        ["notes", "note-tags", "task-learning", "wiki", "search"].map((key) =>
          qc.invalidateQueries({ queryKey: [key] }),
        ),
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });
}
export const label = (n: Entry, key: string) =>
  n.tags
    ?.split(",")
    .find((t) => t.startsWith(key + "="))
    ?.slice(key.length + 1);
export const seconds = (rows: Session[]) => rows.reduce((sum, row) => sum + row.seconds, 0);
export const during = (day: string | null, d: Summary) => !!day && day >= d.monday && day <= d.sunday;
export function planned(tasks: Task[]) {
  const estimates = readLocal<Record<number, number>>("planning.estimates", {});
  return tasks.reduce(
    (sum, t) =>
      sum + (estimates[t.id] ?? (t.startMinute != null && t.endMinute != null ? t.endMinute - t.startMinute : 30)),
    0,
  );
}
export const time = (s: number) =>
  s < 60
    ? s + " 秒"
    : Math.floor(s / 3600)
      ? Math.floor(s / 3600) + " 小时 " + Math.floor((s % 3600) / 60) + " 分"
      : Math.floor(s / 60) + " 分钟";
export function priorities(d: WorkData) {
  return readLocal<number[]>("week.goals." + d.monday, []);
}
export const goalProjects = (d: WorkData, id: number) =>
  d.links.filter((l) => l.goal === id).map((l) => l.project);
export const progress = (g: Goal) => g.progressValue + " / " + g.targetValue + " " + (g.unit ?? "");
export const note = (id: number) => "/notes?note=" + id;

import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { readLocal } from "../../lib/local";
import type { WorkData } from "../../pages/workData";
import type { Project } from "../../lib/types";

import {watchDefaults as defaults,watchRules as rules, watchMatches as matches,type WatchSettings as Settings} from "@lifeos/shared"
export {defaults,rules,matches,type Settings}
type Source=Pick<WorkData,"projects"|"events"|"tasks"|"today">
export function TodayWatch() {
  const settings = readLocal("watch.v1", defaults);
  const options = { enabled: rules.some((r) => settings[r.id]), refetchInterval: 900000, staleTime: 0 };
  const overview = useQuery({
    queryKey: ["notes", "work-insights"],
    queryFn: () => api.get<Omit<Source, "projects">>("/planning/insights"),
    ...options,
  });
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () => api.get<Project[]>("/projects"),
    ...options,
  });
  if (!options.enabled) return null;
  if (overview.isError || projects.isError) return <Link to="/automation">提醒检查失败 · 查看规则</Link>;
  if (!overview.data || !projects.data) return null;
  const data = { ...overview.data, projects: projects.data };
  const rows = matches(data, settings);
  if (!rows.length) return null;
  return (
    <div className="desk-recent" aria-label="自动提醒">
      {rows.map((r) => (
        <Link key={r.id} to={r.to}>
          {r.name} · {r.count(data, settings)} →
        </Link>
      ))}
    </div>
  );
}

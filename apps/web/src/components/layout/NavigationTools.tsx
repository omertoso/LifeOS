import { useEffect, useState, type KeyboardEvent } from "react";
import { useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { WorkspaceDialog } from "../ui/overlays";
import { Folder, BookOpen, Target, Code, Heart, ChevronDown, Star, History, MoreHorizontal } from "lucide-react";
import { api } from "../../lib/api";
import { readLocal, writeLocal } from "../../lib/local";
import type { Project } from "../../lib/types";
import { ROUTE_TITLES } from "./nav-config";

export function useRecentPages() {
  const { pathname, search } = useLocation();
  const full = pathname + search;
  const path = ROUTE_TITLES[full] ? full : pathname;
  useEffect(() => {
    if (!ROUTE_TITLES[path] && !/^\/projects\/\d+$/.test(path)) return;
    const previous = readLocal<string[]>("nav.recent", []);
    writeLocal("nav.recent", [path, ...previous.filter((key) => key !== path)].slice(0, 6));
    window.dispatchEvent(new Event("lifeos:recent"));
  }, [path]);
  return path;
}

export function navKeys(e: KeyboardEvent<HTMLElement>) {
  if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
  const item = e.target as HTMLElement;
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    if (item.getAttribute("aria-expanded") === String(e.key === "ArrowLeft")) {
      e.preventDefault();
      item.click();
    }
    return;
  }
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
  const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")].filter(
    (b) => b.tabIndex >= 0 && !b.closest('[aria-hidden="true"]') && b.offsetHeight > 0,
  );
  const index = buttons.indexOf(item as HTMLButtonElement);
  if (index < 0) return;
  e.preventDefault();
  const next =
    e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : index + (e.key === "ArrowDown" ? 1 : -1);
  const step=e.key==="ArrowUp"||e.key==="End"?-1:1
  let dest=next
  while(buttons[dest]?.matches(".nav-pin"))dest+=step
  buttons[dest]?.focus();
}

const layouts = [
  ["概览", "?section=overview"],
  ["任务", "?view=list"],
  ["看板", "?view=board"],
  ["时间线", "?view=timeline"],
  ["迭代", "?section=cycles"],
  ["里程碑", "/milestones?project="],
] as const;

const symbols = { 文件夹: Folder, 学习: BookOpen, 目标: Target, 开发: Code, 生活: Heart };
const colors = { 默认: "text-2", 黄色: "yellow-ink", 蓝色: "blue", 绿色: "green", 橙色: "orange", 红色: "red" };
type Mark = { icon: keyof typeof symbols; color: keyof typeof colors };
const defaultMark: Mark = { icon: "文件夹", color: "默认" };
function ProjectMark({ mark }: { mark: Mark }) {
  const Icon = symbols[mark.icon] ?? Folder;
  return <Icon aria-hidden size={14} style={{ color: "var(--" + colors[mark.color] + ")" }} />;
}

export function useNavigationTools(go: (path: string) => void) {
  const { pathname, search } = useLocation();
  const projectId = Number(pathname.match(/^\/projects\/(\d+)/)?.[1] ?? 0);
  const [expanded, expand] = useState(projectId || 0);
  const [marks, setMarks] = useState(() => readLocal<Record<number, Mark>>("nav.marks", {}));
  const [editing, edit] = useState<{ project: Project; mark: Mark }>();
  const [more, showMore] = useState(false);
  const [starred, setStars] = useState(() => readLocal<string[]>("nav.favorites", []));
  const [recent, update] = useState(() => readLocal<string[]>("nav.recent", []));
  const [history, showHistory] = useState(false);
  const [favorites, showStars] = useState(true);
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<Project[]>("/projects") });
  useEffect(() => {
    expand(projectId || 0);
  }, [projectId]);
  useEffect(() => {
    const refresh = () => update(readLocal("nav.recent", []));
    window.addEventListener("lifeos:recent", refresh);
    return () => window.removeEventListener("lifeos:recent", refresh);
  }, []);
  function star(key: string) {
    const next = starred.includes(key) ? starred.filter((it) => it !== key) : [key, ...starred];
    setStars(next);
    writeLocal("nav.favorites", next);
  }
  function pin(key: string, label: string) {
    const saved = starred.includes(key);
    return (
      <button
        className="nav-pin"
        aria-label={(saved ? "取消收藏" : "收藏") + label}
        aria-pressed={saved}
        onClick={() => star(key)}
      >
        <Star size={14} fill={saved ? "currentColor" : "none"} />
      </button>
    );
  }
  function shortcuts(keys: string[], isHistory: boolean) {
    const open = isHistory ? history : favorites;
    const links = keys.flatMap((key) => {
      const label = ROUTE_TITLES[key] ?? projects.data?.find((p) => "/projects/" + p.id === key)?.name;
      return label ? [{ key, label }] : [];
    });
    if (!links.length) return null;
    return (
      <div className="nav-mod">
        <button
          className="nav-mod-head"
          aria-expanded={open}
          onClick={() => (isHistory ? showHistory(!open) : showStars(!open))}
        >
          {isHistory ? <History /> : <Star />}
          {isHistory ? "最近访问" : "收藏"}
          <ChevronDown className="nav-mod-arrow" />
        </button>
        {open &&
          links.map(({ key, label }) => (
            <div className="nav-pair" key={key}>
              <button
                className="nav-item nav-item--sub"
                aria-label={(isHistory ? "最近访问" : "打开收藏") + label}
                onClick={() => go(key)}
              >
                <span className="truncate">{label}</span>
              </button>
              {!isHistory && (
                <button className="nav-pin" aria-label={"移除收藏" + label} onClick={() => star(key)}>
                  <Star size={14} fill="currentColor" />
                </button>
              )}
            </div>
          ))}
      </div>
    );
  }
  const active = projects.data?.filter((p) => p.status === "active" || p.id === projectId) ?? [];
  const shown = more ? active : active.filter((p, i) => i < 4 || p.id === projectId);
  const tree = (
    <div className="project-tree">
      {editing && (
        <WorkspaceDialog
          open
          title={"项目标识 · " + editing.project.name}
          onCancel={() => edit(undefined)}
          okText="保存标识"
          onOk={() => {
            const next = { ...marks, [editing.project.id]: editing.mark };
            writeLocal("nav.marks", next);
            setMarks(next);
            edit(undefined);
          }}
        >
          <div className="life-stack">
            <div className="desk-tools">
              <ProjectMark mark={editing.mark} />
              {editing.project.name}
              {pin("/projects/" + editing.project.id, editing.project.name)}
              {starred.includes("/projects/" + editing.project.id) ? "已收藏" : "收藏项目"}
            </div>
            <select
              aria-label="项目图标"
              value={editing.mark.icon}
              onChange={(e) =>
                edit({ ...editing, mark: { ...editing.mark, icon: e.target.value as Mark["icon"] } })
              }
            >
              {Object.keys(symbols).map((key) => (
                <option key={key}>{key}</option>
              ))}
            </select>
            <select
              aria-label="标识颜色"
              value={editing.mark.color}
              onChange={(e) =>
                edit({ ...editing, mark: { ...editing.mark, color: e.target.value as Mark["color"] } })
              }
            >
              {Object.keys(colors).map((key) => (
                <option key={key}>{key}</option>
              ))}
            </select>
          </div>
        </WorkspaceDialog>
      )}
      {projects.isError && <button onClick={() => projects.refetch()}>重新加载项目</button>}
      {shown.map((p) => {
        const base = "/projects/" + p.id;
        const open = expanded === p.id;
        return (
          <div key={p.id}>
            <div className="nav-pair">
              <button
                className="tree-toggle"
                aria-label={"展开项目" + p.name}
                aria-expanded={open}
                onClick={() => expand(open ? 0 : p.id)}
              >
                <ChevronDown size={14} />
              </button>
              <button
                className="tree-name truncate"
                title={p.name}
                aria-label={"进入项目" + p.name}
                aria-current={projectId === p.id ? "page" : undefined}
                onClick={() => {
                  expand(p.id);
                  go(base);
                }}
              >
                <ProjectMark mark={marks[p.id] ?? defaultMark} />
                <span className="truncate">{p.name}</span>
              </button>
              <button
                className="nav-pin"
                aria-label={p.name + " · 更多"}
                title="设置项目标识或收藏"
                onClick={() => edit({ project: p, mark: marks[p.id] ?? defaultMark })}
              >
                <MoreHorizontal size={15} />
              </button>
            </div>
            {open && (
              <div className="tree-views">
                <button
                  aria-label={(starred.includes(base) ? "取消固定" : "固定项目") + p.name}
                  onClick={() => star(base)}
                >
                  {starred.includes(base) ? "取消固定" : "固定到收藏"}
                </button>
                {layouts.map(([label, suffix]) => {
                  const link = suffix.startsWith("/") ? suffix + p.id : base + suffix;
                  return (
                    <button
                      key={link}
                      aria-label={p.name + " · " + label}
                      aria-current={pathname + search === link ? "page" : undefined}
                      onClick={() => go(link)}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
      {active.length > 4 && (
        <button className="tree-more" onClick={() => showMore(!more)}>
          <MoreHorizontal size={14} />
          {more ? "收起" : "全部进行中 · " + active.length}
        </button>
      )}
    </div>
  );
  return {
    pin,
    tree,
    favorites:shortcuts(starred,false),
    recent:shortcuts(recent.filter(k=>k!==pathname+search),true)
  };
}

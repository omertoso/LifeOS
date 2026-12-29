import { QueryError } from "./ui/query-error";
import { useFeedback, WorkspaceDialog } from "@/components/ui/overlays";
import { TextInput } from "@/components/ui/fields";
import { EmptyState } from "@/components/ui/index";
import { NAV_MODULES, PINNED } from "./layout/nav-config";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LucideLoaderCircle, LucideSearch } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import type { SearchHit, SearchResult } from "../lib/types";

/** 分组图标（纯文本符号，避免额外依赖） */
const GROUP_ICON: Record<string, string> = {
  tasks: "✓",
  notes: "✎",
  reading: "✎",
  diary: "☷",
  ledger: "¥",
  projects: "▣",
  milestones: "◆",
  goals: "◎",
  habits: "↻",
  renewals: "⏰",
};

/** 快捷导航：没输入关键词时展示 */
const QUICK_NAV = [...PINNED, ...NAV_MODULES.flatMap(group => group.items)]
  .map(({label, key}) => ({label, route:key}));

type HashMode = "create" | "open" | "weight" | "renewal";

const HASH_COMMANDS: { hash: string; aliases: string[]; label: string; mode: HashMode; route: string }[] = [
  { hash: "笔记", aliases: ["想法", "记"], label: "笔记", mode: "create", route: "/notes" },
  { hash: "任务", aliases: ["做"], label: "任务", mode: "create", route: "/tasks" },
  { hash: "项目", aliases: [], label: "项目", mode: "create", route: "/projects" },
  { hash: "习惯", aliases: [], label: "习惯", mode: "create", route: "/habits" },
  { hash: "目标", aliases: [], label: "目标", mode: "create", route: "/goals" },
  { hash: "日记", aliases: [], label: "日记", mode: "create", route: "/diary" },
  { hash: "到期", aliases: ["提醒"], label: "到期提醒", mode: "renewal", route: "/renewals" },
  { hash: "健康", aliases: ["体重"], label: "健康", mode: "weight", route: "/health" },
  { hash: "今日", aliases: [], label: "今日", mode: "open", route: "/" },
  { hash: "日历", aliases: [], label: "日历", mode: "open", route: "/calendar" },
  { hash: "监控", aliases: [], label: "监控", mode: "open", route: "/monitors" },
  { hash: "记账", aliases: [], label: "记账", mode: "open", route: "/ledger" },
  { hash: "回收站", aliases: ["恢复"], label:"回收站",mode:"open",route:"/backup?recycle=1" },
  { hash: "周报", aliases: ["月报","季报","年报","复盘"], label: "周报月报", mode: "open", route: "/reports" },
  { hash: "备份", aliases: [], label: "数据备份", mode: "open", route: "/backup" },
];

type PaletteAction = {
  key: string;
  title: string;
  subtitle: string;
  /** 回车先把输入补成这条命令，等你写完内容再执行 */
  fill?: string;
  route?: string;
  create?: "note" | "task" | "project" | "habit" | "goal" | "diary" | "renewal" | "weight";
  payload?: string;
};

function namesOf(cmd: (typeof HASH_COMMANDS)[number]): string[] {
  return [cmd.hash, ...cmd.aliases];
}

/** `#笔记 内容` 这类句子。没有 # 时返回 null，走原来的搜索。 */
function hashActions(raw: string): PaletteAction[] | null {
  const text = raw.trim();
  if (!text.startsWith("#")) return null;
  const body = text.slice(1).trim();
  const splitAt = body.search(/\s/);
  const token = (splitAt < 0 ? body : body.slice(0, splitAt)).trim();
  const rest = splitAt < 0 ? "" : body.slice(splitAt + 1).trim();
  const matches = HASH_COMMANDS.filter((cmd) => !token || namesOf(cmd).some((name) => name.startsWith(token)));
  const exact = HASH_COMMANDS.find((cmd) => namesOf(cmd).includes(token));

  if (exact && exact.mode === "open") {
    const q = rest ? `?q=${encodeURIComponent(rest)}` : "";
    const route = exact.route === "/monitors" || exact.route === "/projects" ? `${exact.route}${q}` : exact.route;
    return [{
      key: exact.hash,
      title: rest ? `打开${exact.label}：${rest}` : `打开${exact.label}`,
      subtitle: "回车进入",
      route,
    }];
  }

  if (exact) {
    if (!rest) {
      return [{
        key: exact.hash,
        title: `#${exact.hash}`,
        subtitle: hintFor(exact.mode),
        fill: `#${exact.hash} `,
      }];
    }
    return [{
      key: exact.hash,
      title: titleFor(exact, rest),
      subtitle: "回车执行",
      create: createKind(exact),
      payload: rest,
      route: exact.route,
    }];
  }

  if (matches.length === 0) {
    return [{ key: "none", title: "没有这个功能", subtitle: "输入 # 查看全部", fill: "#" }];
  }
  return matches.map((cmd) => ({
    key: cmd.hash,
    title: `#${cmd.hash}  ${cmd.label}`,
    subtitle: cmd.mode === "open" ? "回车打开" : hintFor(cmd.mode),
    fill: `#${cmd.hash} `,
  }));
}

function hintFor(mode: HashMode): string {
  if (mode === "weight") return "后面写体重，单位公斤，回车记下";
  if (mode === "renewal") return "后面写名称和日期，如 域名 2027-01-01";
  if (mode === "open") return "回车打开";
  return "后面写内容，回车创建";
}

function titleFor(cmd: (typeof HASH_COMMANDS)[number], rest: string): string {
  if (cmd.mode === "weight") return `记下体重 ${rest} kg`;
  if (cmd.mode === "renewal") return `创建到期提醒：${rest}`;
  if (cmd.mode === "open") return `打开${cmd.label}`;
  return `创建${cmd.label}：${rest}`;
}

function createKind(cmd: (typeof HASH_COMMANDS)[number]): PaletteAction["create"] {
  if (cmd.mode === "weight") return "weight";
  if (cmd.mode === "renewal") return "renewal";
  if (cmd.hash === "笔记") return "note";
  if (cmd.hash === "任务") return "task";
  if (cmd.hash === "项目") return "project";
  if (cmd.hash === "习惯") return "habit";
  if (cmd.hash === "目标") return "goal";
  if (cmd.hash === "日记") return "diary";
  return undefined;
}

function todayStamp(): string {
  const now = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { message } = useFeedback();
  const inputRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [cursor, setCursor] = useState(0);
  const results = useRef<HTMLDivElement>(null);
  useEffect(() => { results.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({block:"nearest"}); }, [cursor]);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 180);
    return () => clearTimeout(t);
  }, [q]);

  // 每次打开都清空
  useEffect(() => {
    if (open) {
      setQ("");
      setDebounced("");
      setCursor(0);
    }
  }, [open]);

  const searching = q.trim().length > 0;
  const actions = useMemo(() => hashActions(q), [q]);
  const result = useQuery({
    queryKey: ["search", "workbench", debounced],
    queryFn: () => api.get<SearchResult>(`/search?scope=workbench&q=${encodeURIComponent(debounced)}`),
    enabled: open && debounced.length > 0 && actions == null,
  });

  const groups=useMemo(()=>{
    const query=debounced.toLowerCase()
    const matches=[...QUICK_NAV,{label:"回收站",route:"/backup?recycle=1"}].filter(n=>query&&(n.label+" "+n.route+" "+(n.route==="/reports"?"季报 年报 周期复盘":"")).toLowerCase().includes(query))
    const nav=matches.map((n,id)=>({id,title:n.label,type:"page",label:"导航",route:n.route,subtitle:"打开页面"}))
    return [...(result.data?.groups??[]),...(nav.length?[{type:"page",label:"导航",items:nav}]:[])]
  },[result.data,debounced])
  /** 扁平化命中列表，供上下键移动。# 命令单独成一组可选项。 */
  const flat: SearchHit[] = useMemo(
    () => (actions ? [] : groups.flatMap((g) => g.items)),
    [actions, groups],
  );
  const actionKey = actions?.map((item) => item.key).join("|") ?? "";

  useEffect(() => setCursor(0), [actionKey, debounced]);

  const go = (route: string) => {
    onClose();
    navigate(route);
  };

  const runAction = async (action: PaletteAction) => {
    if (running) return;
    if (action.fill != null) {
      const next = action.fill;
      setQ(next);
      // 选中功能后光标留在句子末尾，接着写内容，不用再点一次输入框
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.setSelectionRange(next.length, next.length);
      });
      return;
    }
    if (action.create && action.payload) {
      setRunning(true);
      try {
        await createFromPalette(action.create, action.payload);
        void qc.invalidateQueries();
        void message.success(action.title);
        onClose();
        if (action.route) navigate(action.route);
      } catch (e) {
        void message.error(e instanceof Error ? e.message : "没有创建成功");
      } finally {
        setRunning(false);
      }
      return;
    }
    if (action.route) go(action.route);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229 || (e.repeat && e.key === "Enter")) return;
    const max = actions ? actions.length : searching ? flat.length : QUICK_NAV.length;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setCursor((c) => (max ? (c + 1) % max : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setCursor((c) => (max ? (c - 1 + max) % max : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (actions) {
        const action = actions[cursor] ?? actions[0];
        if (action) void runAction(action);
      } else if (searching) {
        const hit = flat[cursor];
        if (hit && debounced===q.trim()) go(hit.route);
      } else {
        const nav = QUICK_NAV[cursor];
        if (nav) go(nav.route);
      }
    }
  };

  return (
    <WorkspaceDialog
      open={open}
      onCancel={onClose}
      footer={null}
      afterOpenChange={(opened) => {
        if (opened) inputRef.current?.focus();
      }}
      width={640}
      styles={{ body: { padding: 0 } }}
      title={null}
      closable={false}
    >
      <div
        className="flex items-center gap-2 px-4 py-3"
        style={{ borderBottom: "1px solid var(--line)" }}
      >
        <LucideSearch style={{ color: "var(--yellow-ink)" }} />
        <TextInput
          ref={inputRef}
          variant="borderless" role="combobox" aria-label="搜索与命令" aria-expanded={open} aria-controls="palette-options"
          aria-activedescendant={(actions?.length ?? (searching ? flat.length : QUICK_NAV.length)) > cursor ? "command-" + cursor : undefined}
          placeholder="搜索工作台，输入 # 查看命令"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
          style={{ fontSize: 14, color: "var(--text)" }}
        />
        {result.isFetching && <LucideLoaderCircle size={16} className="animate-spin"/>}
        <span className="shrink-0 text-[11px]" style={{ color: "var(--text-3)" }}>
          ESC
        </span>
      </div>

      <div ref={results} id="palette-options" role="listbox" aria-label="搜索结果" className="max-h-[420px] overflow-auto px-2 py-2">
        {!searching ? (
          <>
            <div className="px-2 pb-1 text-[11px]" style={{ color: "var(--text-3)" }}>快捷导航</div>
            <div className="flex flex-wrap gap-1.5 px-2 pb-1">
              {QUICK_NAV.map((nav, i) => (
                <button
                  key={nav.route}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => go(nav.route)}
                  id={"command-"+i} role="option" aria-selected={cursor===i} onMouseEnter={() => setCursor(i)}
                  className="px-2.5 py-1.5 text-[13px] transition"
                  style={
                    cursor === i
                      ? { background: "var(--yellow-bg)", color: "var(--yellow-ink)", border: "1px solid var(--yellow-line)" }
                      : { background: "transparent", color: "var(--text-2)", border: "1px solid transparent" }
                  }
                >
                  {nav.label}
                </button>
              ))}
            </div>
          </>
        ) : actions ? (
          <ul>
            {actions.map((action, i) => {
              const active = i === cursor;
              return (
                <li key={action.key}>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void runAction(action)}
                    id={"command-"+i} role="option" aria-selected={cursor===i} onMouseEnter={() => setCursor(i)}
                    className="flex w-full items-start gap-2.5 px-2 py-2 text-left"
                    style={{ background: active ? "var(--yellow-bg)" : "transparent", color: "var(--text)" }}
                  >
                    <span className="mt-0.5 w-4 shrink-0 text-center text-[13px]" style={{ color: active ? "var(--yellow-ink)" : "var(--text-3)" }}>
                      {active ? "→" : "#"}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium">{action.title}</span>
                      <span className="mt-0.5 block truncate text-[11px]" style={{ color: "var(--text-3)" }}>{action.subtitle}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : result.isError ? <QueryError retry={()=>result.refetch()}/> : result.isLoading ? (
          <div className="py-12 text-center">
            <LucideLoaderCircle size={16} className="animate-spin"/>
          </div>
        ) : flat.length === 0 ? (
          <EmptyState>{`没找到和「${debounced}」有关的内容`}</EmptyState>
        ) : (
          groups.map((g) => (
            <div key={g.type} className="mb-2">
              <div className="px-2 pb-1 text-[11px]" style={{ color: "var(--text-3)" }}>
                {g.label} · {g.items.length}
              </div>
              <ul>
                {g.items.map((hit) => {
                  const idx = flat.indexOf(hit);
                  const active = idx === cursor;
                  return (
                    <li key={`${hit.type}-${hit.id}`}>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => go(hit.route)}
                        id={"command-"+idx} role="option" aria-selected={active} onMouseEnter={() => setCursor(idx)}
                        className="flex w-full items-start gap-2.5 px-2 py-2 text-left transition"
                        style={{
                          background: active ? "var(--yellow-bg)" : "transparent",
                          color: "var(--text)",
                        }}
                      >
                        <span
                          className="mt-0.5 w-4 shrink-0 text-center text-[13px]"
                          style={{ color: active ? "var(--yellow-ink)" : "var(--text-3)" }}
                        >
                          {GROUP_ICON[hit.type] ?? "•"}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium" style={{ color: "var(--text)" }}>
                            {hit.title}
                          </span>
                          {hit.subtitle && (
                            <span className="mt-0.5 block truncate text-[11px]" style={{ color: "var(--text-3)" }}>
                              {hit.subtitle}
                            </span>
                          )}
                        </span>
                        <span className="work-tag shrink-0 text-[11px]">{hit.label}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </div>
    </WorkspaceDialog>
  );
}

async function createFromPalette(kind: NonNullable<PaletteAction["create"]>, payload: string): Promise<void> {
  if (kind === "note") {
    await api.post("/notes", { title: payload, body: "", inbox: true });
    return;
  }
  if (kind === "task") {
    await api.post("/tasks", { title: payload });
    return;
  }
  if (kind === "project") {
    await api.post("/projects", { name: payload });
    return;
  }
  if (kind === "habit") {
    await api.post("/habits", { name: payload });
    return;
  }
  if (kind === "goal") {
    await api.post("/goals", { title: payload, targetValue: 100 });
    return;
  }
  if (kind === "diary") {
    await api.post("/diary", { body: payload, heading: payload.slice(0, 40) });
    return;
  }
  if (kind === "weight") {
    const kg = Number(payload);
    if (!Number.isFinite(kg) || kg < 20 || kg > 400) throw new Error("体重写成公斤，例如 #健康 72.4");
    await api.put(`/health/${todayStamp()}`, { weightKg: kg });
    return;
  }
  const matched = payload.match(/^(.*\S)\s+(\d{4}-\d{2}-\d{2})$/);
  const name = matched?.[1];
  const dueDay = matched?.[2];
  if (!name || !dueDay) throw new Error("写成 #到期 名称 2027-01-01");
  await api.post("/renewals", { name, dueDay });
}

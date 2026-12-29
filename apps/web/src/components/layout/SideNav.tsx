import { Popover } from "radix-ui";
import { useNavSettings } from "./NavSettings";
import { navKeys, useNavigationTools } from "./NavigationTools";
import { useDesk } from "../workbench/context";
import { useQuery } from "@tanstack/react-query";
import type { OverviewToday } from "../../lib/types";
import { api } from "../../lib/api";
import { ChevronDown, Search, Plus, X } from "lucide-react";
import { useEffect, useRef, useState, useLayoutEffect, useId } from "react";
import { ROUTE_MODULE, PINNED, type NavModule } from "./nav-config";
import dayjs from "dayjs";
import { calendarDays, calendarQueries } from "../../lib/calendar";
import { Logo } from "./Logo";

/**
 * 预取：鼠标悬停导航项时提前拉取该页数据与代码。
 *
 * 用户点击前的 100–300ms 悬停时间正好覆盖请求耗时，
 * 点击时数据已在缓存里，页面切换从 44–139ms 降到接近即时。
 *
 * queryKey 必须与各页面 useQuery 完全一致（含参数），否则命中不了缓存。
 */
export const PREFETCH_ROUTES: Record<string, readonly { key: readonly unknown[]; url: string }[]> = {
  "/": [{ key: ["overview"], url: "/overview/today?view=core" }],
  "/tasks": [
    { key: ["tasks", "open", undefined, undefined, "default"], url: "/tasks?view=open" },
    { key: ["task-tags"], url: "/tasks/tags" },
    // 任务表单的"所属项目 / 里程碑"下拉要用到项目列表
    { key: ["projects"], url: "/projects" },
  ],
  get "/calendar"() {
    return calendarQueries(calendarDays(dayjs(), "month"));
  },
  "/habits": [{ key: ["habits"], url: "/habits" }],
  "/ledger": [
    { key: ["ledger-summary", currentMonthKey()], url: `/ledger/summary?month=${currentMonthKey()}` },
  ],
  "/diary": [{ key: ["diary"], url: "/diary" }],
  "/health": [{ key: ["health"], url: "/health?days=120" }],
  "/monitors": [{ key: ["monitors"], url: "/monitors" }],
  "/reading": [{ key: ["reading"], url: "/reading" }],
  "/areas": [{ key: ["notes", "areas"], url: "/workbench/areas" }],
  "/goals": [{ key: ["goals"], url: "/goals" }],
  "/projects": [{ key: ["projects"], url: "/projects" }],
  "/notes": [
    { key: ["notes", "inbox", "", undefined, null, "default"], url: "/notes?view=inbox" },
    { key: ["note-tags"], url: "/notes/tags" },
  ],
  "/renewals": [{ key: ["renewals"], url: "/renewals" }],
  "/reports": [{ key: ["reports", "weekly", undefined], url: "/reports?kind=weekly" }],
  "/backup": [{ key: ["backup-setting"], url: "/backup/setting" }],
};

/** 当前月份 YYYY-MM（与页面里的 localMonth() 一致） */
function currentMonthKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
export function SideNav({
  compact = false,
  current,
  onDismiss,
  onNavigate,
  onSearch,
  counts,
  onPrefetch,
}: {
  compact?: boolean;
  current: string;
  onDismiss?: () => void;
  onNavigate: (key: string) => void;
  onSearch: () => void;
  /** 路由 → 计数，真实数据由外部传入 */
  counts?: Record<string, string>;
  /** 悬停时预取该页数据 */
  onPrefetch?: (key: string) => void;
}) {
  const { capture } = useDesk();
  const [popup, setPopup] = useState<string>();
  const navigate = (key: string) => {
    setPopup(undefined);
    onNavigate(key);
  };
  const { pin, tree, favorites, recent } = useNavigationTools(navigate);
  const summary = useQuery({
    queryKey: ["overview", "lifeos"],
    queryFn: () => api.get<OverviewToday["lifeos"]>("/overview/lifeos"),
  });
  const inboxCount = summary.data?.inboxNotes;
  const { modules, control } = useNavSettings();
  const hover = (key: string) => onPrefetch?.(key);
  const activeModule = ROUTE_MODULE[current];
  const [selected, select] = useState<string | undefined>(activeModule);
  const root = useRef<HTMLElement>(null);
  const prefix = useId();
  const enter = useRef(false);
  useLayoutEffect(() => {
    setPopup(undefined);
    select(activeModule);
  }, [activeModule, current, compact]);
  useLayoutEffect(() => {
    if (compact || !selected) return;
    const group = root.current?.querySelector<HTMLElement>(".nav-section[data-open]");
    if (!group) return;
    const list = group.closest(".nav-scroll");
    const first = group.querySelector<HTMLButtonElement>(".nav-children .nav-item");
    if (enter.current) {
      first?.focus({ preventScroll: true });
      enter.current = false;
    }
    if (!list) return;
    const frame = list.getBoundingClientRect();
    const box = group.getBoundingClientRect();
    if (box.top < frame.top || box.bottom > frame.bottom) {
      list.scrollTop += Math.min(box.top - frame.top, box.bottom - frame.bottom);
    }
  }, [selected, compact]);
  useEffect(() => {
    if (!compact)
      root.current
        ?.querySelector<HTMLElement>(".nav-children [aria-current=page]")
        ?.scrollIntoView({ block: "nearest" });
  }, [current, compact]);
  function children(context: NavModule) {
    return (
      <div className="nav-children" id={prefix + context.id}>
        {context.items.map((it) => (
          <div key={it.key}>
            <div className="nav-pair">
              <button
                title={it.label}
                aria-label={it.label}
                type="button"
                className={`nav-item nav-item--sub ${current === it.key ? "on" : ""}`}
                aria-current={current === it.key ? "page" : undefined}
                onClick={() => navigate(it.key)}
                onMouseEnter={() => hover(it.key)}
                onFocus={() => hover(it.key)}
              >
                {it.icon}
                <span>{it.label}</span>
                {(counts?.[it.key] ?? it.count) && <span className="cd">{counts?.[it.key] ?? it.count}</span>}
              </button>
              {it.key === "/projects" && (
                <button
                  className="nav-pin"
                  aria-label="从导航创建项目"
                  onClick={() => navigate("/projects?create=1")}
                >
                  <Plus size={15} />
                </button>
              )}
              {pin(it.key, it.label)}
            </div>
          </div>
        ))}

        {context.items.some((it) => it.key === "/projects") && tree}
      </div>
    );
  }
  function section(m: NavModule) {
    const open = compact ? popup === m.id : selected === m.id;
    const trigger = (
      <button
        type="button"
        className={"nav-mod-head nav-group" + (m.id === activeModule ? " has-active" : "")}
        data-group={m.id}
        title={m.label}
        aria-label={m.label}
        aria-expanded={open}
        aria-controls={open ? prefix + m.id : undefined}
        onClick={compact ? undefined : () => select(open ? undefined : m.id)}
      >
        {m.icon}
        <span className="nav-mod-label">{m.label}</span>
        <ChevronDown className="nav-mod-arrow" aria-hidden />
      </button>
    );
    return (
      <div key={m.id} className="nav-section" data-open={open ? "yes" : undefined}>
        {compact ? (
          <Popover.Root open={open} onOpenChange={(v) => setPopup(v ? m.id : undefined)}>
            <Popover.Trigger asChild>{trigger}</Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                side="right"
                align="start"
                sideOffset={9}
                collisionPadding={8}
                className="nav-flyout"
                aria-label={m.label}
                onCloseAutoFocus={(e) => {
                  if (
                    !root.current?.contains(document.activeElement) &&
                    document.activeElement !== document.body
                  )
                    e.preventDefault();
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowLeft" && !(e.target as HTMLElement).hasAttribute("aria-expanded")) {
                    e.stopPropagation();
                    setPopup(undefined);
                  } else if (e.key !== "Escape") {
                    e.stopPropagation();
                    navKeys(e);
                  }
                }}
              >
                <strong>{m.label}</strong>
                {children(m)}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        ) : (
          <>
            {trigger}
            {open && children(m)}
          </>
        )}
      </div>
    );
  }
  return (
    <>
      <div className="side-brand">
        <div className="side-lockup">
          <Logo size={32} />
          <div className="side-name">
            <span>LIFE</span>
            <span>OS</span>
          </div>
          {onDismiss ? (
            <button
              type="button"
              className="ml-auto grid h-11 w-11 place-items-center"
              aria-label="关闭导航"
              onClick={onDismiss}
            >
              <X size={19} aria-hidden />
            </button>
          ) : (
            <span className="side-sub">
              PERSONAL
              <br />
              WORKBENCH
            </span>
          )}
        </div>
      </div>

      <button type="button" aria-label="搜索与命令" className="side-search" onClick={onSearch}>
        <Search aria-hidden />
        <span>搜索与命令</span>
        <kbd>{navigator.platform.includes("Mac") ? "⌘K" : "Ctrl K"}</kbd>
      </button>

      <nav
        ref={root}
        className="side-nav"
        aria-label="主导航"
        onKeyDown={(event) => {
          const target = event.target as HTMLElement;
          if (!root.current?.contains(target)) return;
          const group = target.closest<HTMLElement>(".nav-section");
          if (compact && event.key === "ArrowRight" && target.matches(".nav-group")) {
            event.preventDefault();
            target.click();
            return;
          }
          if (group && !compact) {
            if (event.key === "ArrowRight" && target.matches(".nav-group")) {
              event.preventDefault();
              const child = group.querySelector<HTMLButtonElement>(".nav-children .nav-item");
              if (child) child.focus();
              else {
                enter.current = true;
                target.click();
              }
              return;
            }
            if (
              (event.key === "ArrowLeft" || event.key === "Escape") &&
              group.hasAttribute("data-open") &&
              !target.matches(".tree-toggle[aria-expanded=true]")
            ) {
              event.preventDefault();
              event.stopPropagation();
              select(undefined);
              group.querySelector<HTMLButtonElement>(".nav-group")?.focus();
              return;
            }
          }
          navKeys(event);
        }}
      >
        <button
          className="nav-item nav-capture"
          aria-label="收集新内容"
          title="快速收集"
          onClick={() => {
            onDismiss?.();
            capture();
          }}
        >
          <Plus />
          <span>快速收集</span>
          <kbd>{navigator.platform.includes("Mac") ? "⌘ J" : "Ctrl J"}</kbd>
        </button>
        {PINNED.map((it) => (
          <div className="nav-pair" key={it.key}>
            <button
              type="button"
              title={it.label}
              className={`nav-item nav-item--solo ${current === it.key ? "on" : ""}`}
              aria-current={current === it.key ? "page" : undefined}
              aria-label={it.label}
              onClick={() => onNavigate(it.key)}
              onMouseEnter={() => hover(it.key)}
              onFocus={() => hover(it.key)}
            >
              {it.icon}
              <span>{it.label}</span>
              {it.key === "/inbox" && !!inboxCount && (
                <span className="cd" title="待整理笔记">
                  {inboxCount}
                </span>
              )}
            </button>
            {pin(it.key, it.label)}
          </div>
        ))}
        <div className="nav-scroll">
          <div className="nav-shortcuts">{favorites}</div>
          {modules.map(section)}
          <div className="nav-shortcuts nav-history">{recent}</div>
        </div>
      </nav>

      <div className="side-foot">
        <i className="pulse-dot" />
        <span>本地存储</span>
        {control}
      </div>
    </>
  );
}

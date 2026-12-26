import { useEffect, useState } from "react";
import { NAV_MODULES, ROUTE_MODULE, TODAY_ITEM } from "./nav-config";
import dayjs from "dayjs";
import { calendarDays, calendarQueries } from "../../lib/calendar";
import { Logo } from "./Logo";

const STORAGE_KEY = "lifeos.nav.collapsed";

/**
 * 预取：鼠标悬停导航项时提前拉取该页数据与代码。
 *
 * 用户点击前的 100–300ms 悬停时间正好覆盖请求耗时，
 * 点击时数据已在缓存里，页面切换从 44–139ms 降到接近即时。
 *
 * queryKey 必须与各页面 useQuery 完全一致（含参数），否则命中不了缓存。
 */
export const PREFETCH_ROUTES: Record<string, readonly { key: readonly unknown[]; url: string }[]> = {
  "/": [{ key: ["overview"], url: "/overview/today" }],
  "/tasks": [
    { key: ["tasks", "open", undefined, undefined, "default"], url: "/tasks?view=open" },
    { key: ["task-tags"], url: "/tasks/tags" },
    // 任务表单的"所属项目 / 里程碑"下拉要用到项目列表
    { key: ["projects"], url: "/projects" },
  ],
  get "/calendar"() { return calendarQueries(calendarDays(dayjs(), "month")); },
  "/habits": [{ key: ["habits"], url: "/habits" }],
  "/ledger": [{ key: ["ledger-summary", currentMonthKey()], url: `/ledger/summary?month=${currentMonthKey()}` }],
  "/diary": [{ key: ["diary"], url: "/diary" }],
  "/contacts": [
    { key: ["contacts", "all"], url: "/contacts" },
    { key: ["contact-reminders"], url: "/contacts/reminders" },
  ],
  "/health": [{ key: ["health"], url: "/health?days=120" }],
  "/monitors": [{ key: ["monitors"], url: "/monitors" }],
  "/reading": [{ key: ["reading"], url: "/reading" }],
  "/goals": [{ key: ["goals"], url: "/goals" }],
  "/projects": [{ key: ["projects"], url: "/projects" }],
  "/notes": [
    { key: ["notes", "inbox", "", undefined, null, "default"], url: "/notes?view=inbox" },
    { key: ["note-tags"], url: "/notes/tags" },
  ],
  "/renewals": [{ key: ["renewals"], url: "/renewals" }],
  "/leads": [{ key: ["leads"], url: "/leads" }],
  "/reports": [{ key: ["reports", "weekly", undefined], url: "/reports?kind=weekly" }],
  "/backup": [{ key: ["backup-setting"], url: "/backup/setting" }],
};

/** 当前月份 YYYY-MM（与页面里的 localMonth() 一致） */
function currentMonthKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
/** 读取折叠状态：默认全部展开 */
function loadCollapsed(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? new Set(arr.filter((x): x is string => typeof x === "string")) : new Set();
  } catch {
    return new Set();
  }
}

/**
 * 侧栏：品牌 + 检索 + 两级导航 + 状态行
 *
 * 一级模块可折叠，折叠状态存 localStorage。当前路由所在模块始终展开，
 * 避免折叠后找不到当前页面。
 *
 * 桌面端常驻，窄屏（<1024）放进抽屉复用同一份内容。
 */
export function SideNav({
  current,
  onNavigate,
  onSearch,
  counts,
  onPrefetch,
}: {
  current: string;
  onNavigate: (key: string) => void;
  onSearch: () => void;
  /** 路由 → 计数，真实数据由外部传入 */
  counts?: Record<string, string>;
  /** 悬停时预取该页数据 */
  onPrefetch?: (key: string) => void;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(loadCollapsed);
  const hover = (key: string) => onPrefetch?.(key);

  // 当前路由所在模块：始终展开
  const activeModule = ROUTE_MODULE[current];

  useEffect(() => {
    if (!activeModule) return;
    setCollapsed((prev) => {
      if (!prev.has(activeModule)) return prev;
      const next = new Set(prev);
      next.delete(activeModule);
      return next;
    });
  }, [activeModule]);

  const toggle = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
      } catch {
        // 隐私模式下写不进去，忽略
      }
      return next;
    });
  };

  return (
    <>
      <div className="side-brand">
        <div className="side-lockup">
          <Logo size={38} />
          <div className="side-name">
            <span>LIFE</span>
            <span>OS</span>
          </div>
          <span className="side-sub">PERSONAL<br />TERMINAL</span>
        </div>
      </div>

      <button type="button" className="side-search" onClick={onSearch}>
        <span>&gt;_</span>
        <span>搜索与命令</span>
        <kbd>⌘K</kbd>
      </button>

      <nav className="side-nav">
        {/* 独立入口：最高频，不参与折叠 */}
        <button
          type="button"
          className={`nav-item nav-item--solo ${current === TODAY_ITEM.key ? "on" : ""}`}
          aria-current={current === TODAY_ITEM.key ? "page" : undefined}
          onClick={() => onNavigate(TODAY_ITEM.key)}
          onMouseEnter={() => hover(TODAY_ITEM.key)}
          onFocus={() => hover(TODAY_ITEM.key)}
        >
          {TODAY_ITEM.icon}
          {TODAY_ITEM.label}
          {counts?.[TODAY_ITEM.key] && <span className="cd">{counts[TODAY_ITEM.key]}</span>}
        </button>

        {NAV_MODULES.map((m) => {
          const isCollapsed = collapsed.has(m.id);
          const hasActive = m.items.some((it) => it.key === current);
          return (
            <div key={m.id} className={`nav-mod ${isCollapsed ? "is-collapsed" : ""}`}>
              <button
                type="button"
                className={`nav-mod-head ${hasActive ? "has-active" : ""}`}
                aria-expanded={!isCollapsed}
                onClick={() => toggle(m.id)}
              >
                {m.icon}
                <span className="nav-mod-label">{m.label}</span>
                <span className="nav-mod-en">{m.en}</span>
                <span className="nav-mod-arrow" aria-hidden="true">
                  ▾
                </span>
              </button>

              <div className="nav-mod-body" aria-hidden={isCollapsed}>
                <div className="nav-mod-items">
                  {m.items.map((it) => (
                    <button
                      key={it.key}
                      tabIndex={isCollapsed ? -1 : 0}
                      type="button"
                      className={`nav-item nav-item--sub ${current === it.key ? "on" : ""}`}
                      aria-current={current === it.key ? "page" : undefined}
                      onClick={() => onNavigate(it.key)}
                      onMouseEnter={() => hover(it.key)}
                      onFocus={() => hover(it.key)}
                    >
                      {it.icon}
                      {it.label}
                      {(counts?.[it.key] ?? it.count) && <span className="cd">{counts?.[it.key] ?? it.count}</span>}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          );
        })}
      </nav>

      <div className="side-foot">
        <i className="pulse-dot" />
        LOCAL · SQLite
      </div>
    </>
  );
}

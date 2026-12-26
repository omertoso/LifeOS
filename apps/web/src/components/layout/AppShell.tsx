import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { SideNav, PREFETCH_ROUTES } from "./SideNav";
import { TopBar } from "./TopBar";
import { LoadBar } from "./LoadBar";
import { ROUTE_TITLES } from "./nav-config";
import { Topography } from "./Topography";
import { PageSkeleton } from "../ui";
import { api } from "../../lib/api";
import type { BackupSetting } from "../../lib/types";
import { useBreakpoint } from "../../hooks/useBreakpoint";
import { useTheme } from "../../hooks/useTheme";
import { prefetchPageCode } from "../../pages/routes";

// 检索面板、窄屏抽屉只在用到时才加载：它们带着 Modal / Input / Drawer 等
// 一大批 antd 组件，放进首屏入口会让第一次打开多下载几百 KB。
const CommandPalette = lazy(() => import("../CommandPalette").then((m) => ({ default: m.CommandPalette })));
const MobileNav = lazy(() => import("./MobileNav").then((m) => ({ default: m.MobileNav })));

/** 列表型页面的骨架用行，卡片型用卡片（切换时的占位形状尽量贴近真实内容） */
const ROW_SHAPED = new Set(["/tasks", "/notes", "/leads", "/renewals", "/contacts", "/backup"]);
/** 项目档案是卡片，点进去的工作区是行：按完整路径区分 */
const ROW_SHAPED_PATH = /^\/projects\/\d+/;

/**
 * 路由就绪探针：放在 Suspense 内部 —— 目标页的懒加载代码解析完成、
 * 真正提交之后它才会挂载，所以它挂载即代表"新页面已就绪"。
 */
function RouteReady({ onReady }: { onReady: (path: string) => void }) {
  const { pathname } = useLocation();
  useLayoutEffect(() => onReady(pathname), [pathname, onReady]);
  return null;
}

/**
 * 应用外壳：侧栏 + 顶栏 + 内容区 + 状态条 + 加载进度条
 *
 * 响应式：
 *   ≥1024  侧栏常驻
 *   <1024  侧栏收进抽屉，顶栏出现汉堡按钮
 *
 * 全局能力：⌘K 命令面板、底层技术纹理、悬停预取。
 */
export function AppShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const content = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    content.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [location.pathname]);
  const bp = useBreakpoint();
  const { mode, toggle } = useTheme();
  const qc = useQueryClient();
  const [paletteOpen, setPaletteOpen] = useState(false);
  // 检索面板第一次打开后保持挂载，之后开合能走关闭动画
  const [paletteMounted, setPaletteMounted] = useState(false);
  const [navOpen, setNavOpen] = useState(false);

  /** 已就绪（代码已提交）的路由；初始为空串，所以首次进入懒加载页面时进度条会立刻出现 */
  const [committedPath, setCommittedPath] = useState("");
  const onRouteReady = useCallback((path: string) => setCommittedPath(path), []);

  // 状态条上的备份状态读真实设置：没开就写没开，不再写死一句 OK
  const backup = useQuery({
    queryKey: ["backup-setting"],
    queryFn: () => api.get<BackupSetting>("/backup/setting"),
    staleTime: 60_000,
  });
  const bs = backup.data;
  const backupStatus = !bs
    ? { text: "…", warn: false }
    : !bs.dir || !bs.enabled
      ? { text: "未开启", warn: true }
      : bs.lastError
        ? { text: "出错", warn: true }
        : bs.lastRunAt
          ? { text: `${new Date(bs.lastRunAt).toTimeString().slice(0, 5)} OK`, warn: false }
          : { text: "待运行", warn: false };
  const routeLoading = committedPath !== location.pathname;

  const current = `/${location.pathname.split("/")[1] ?? ""}`.replace(/\/+$/, "") || "/";
  const title = ROUTE_TITLES[current] ?? "LifeOS";

  // 窄屏切回宽屏时自动收起抽屉
  useEffect(() => {
    if (bp.up("md")) setNavOpen(false);
  }, [bp.up]);

  useEffect(() => {
    document.title = `${title} · LifeOS`;
  }, [title]);

  // ⌘K / Ctrl+K 唤起命令面板
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteMounted(true);
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (key: string) => {
    prefetch(key);
    setNavOpen(false);
    navigate(key);
  };

  const openSearch = () => {
    setPaletteMounted(true);
    setPaletteOpen(true);
  };

  /**
   * 悬停预取：把该页要用的代码与数据都提前备好。
   *
   * 用户点击前的 100–300ms 悬停时间正好覆盖请求耗时，点击时页面直接读缓存。
   * prefetchQuery 对已缓存且未过期的 key 不会重复请求；页面模块只加载一次。
   */
  const prefetch = useCallback(
    (key: string) => {
      prefetchPageCode(key);
      for (const { key: queryKey, url } of PREFETCH_ROUTES[key] ?? []) {
        void qc.prefetchQuery({ queryKey, queryFn: () => api.get(url), staleTime: 15_000 });
      }
    },
    [qc],
  );

  return (
    <>
      {/* 底层技术纹理：≤3 套，低对比，不拦截交互 */}
      <div className="fx-grid" />
      <Topography className="fx-topo" />

      <LoadBar active={routeLoading} title={title} />

      <div className="shell">
        {bp.up("md") ? (
          <aside className="side">
            <SideNav current={current} onNavigate={go} onSearch={openSearch} onPrefetch={prefetch} />
          </aside>
        ) : (
          <Suspense fallback={null}>
            <MobileNav
              open={navOpen}
              onClose={() => setNavOpen(false)}
              current={current}
              onNavigate={go}
              onSearch={openSearch}
              onPrefetch={prefetch}
            />
          </Suspense>
        )}

        <div className="main">
          <TopBar title={title} onMenu={() => setNavOpen(true)} theme={mode} onToggleTheme={toggle} />

          <main ref={content} className="content" id="content">
            {/* key 随路由变化：切换页面时重播入场动效 */}
            <div key={location.pathname} className="view-enter">
              {/* 懒加载页面加载期间显示同构骨架，避免空白 */}
              <Suspense
                fallback={
                  <PageSkeleton shape={ROW_SHAPED.has(current) || ROW_SHAPED_PATH.test(location.pathname) ? "rows" : "cards"} />
                }
              >
                <Outlet />
                <RouteReady onReady={onRouteReady} />
              </Suspense>
            </div>
          </main>

          <footer className="statusbar">
            <span>LOCAL-FIRST</span>
            <span>
              BACKUP{" "}
              <b className={backupStatus.warn ? "is-warn" : undefined} title={bs?.dir ? `目录 ${bs.dir}` : "还没配置备份目录"}>
                {backupStatus.text}
              </b>
            </span>
            <span className="sp">⌘K 搜索与命令 · 单用户免登录</span>
          </footer>
        </div>
      </div>

      {paletteMounted && (
        <Suspense fallback={null}>
          <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
        </Suspense>
      )}
    </>
  );
}

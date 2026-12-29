import {lazy,Suspense} from "react";
const WorkflowGuide=lazy(()=>import("./WorkflowGuide"));
const WorkspaceBar=lazy(()=>import("./WorkspaceBar").then(m=>({default:m.WorkspaceBar})))
import {useDesk} from "../workbench/context";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { Route, Plus, Timer, LucideMenu, Sun, Moon, Search } from "lucide-react";
import type { ThemeMode } from "../../hooks/useTheme";

/**
 * 顶栏：面包屑 + 元信息 + 主题切换 + 实时时钟
 * 窄屏显示汉堡按钮（<1024），元信息按断点逐级隐藏。
 */
export function TopBar({
  title,
  onMenu,
  onSearch,
  theme,
  onToggleTheme,
}: {
  title: string;
  onSearch: () => void;
  onMenu: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
}) {
  const {capture,focus,session}=useDesk();
  const [guide,setGuide]=useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(t);
  }, []);

  const p = (n: number) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
  const clock = `${p(now.getHours())}:${p(now.getMinutes())}`;

  return (
    <header className="topbar">
      <button type="button" className="topbar-burger" onClick={onMenu} aria-label="打开导航">
        <LucideMenu style={{ fontSize: 13 }} />
      </button>
      <div className="topbar-crumb">
        <span className="topbar-brand">LIFE·OS</span> <span style={{ margin: "0 8px", color: "var(--text-4)" }}>/</span> <b>{title}</b>
      </div>
      <div className="topbar-meta">
        <button type="button" className="desk-launch" aria-label="使用路径" title="使用路径" onClick={()=>setGuide(true)}><Route/><span>使用路径</span></button>
        {guide && <Suspense fallback={null}><WorkflowGuide close={()=>setGuide(false)}/></Suspense>}
        <Suspense fallback={<span style={{width:24}}/>}><WorkspaceBar title={title}/></Suspense>
        {session&&<button className="desk-launch text-yellow" type="button" aria-label="继续专注" title={session.title} onClick={()=>focus(session.taskId)}><Timer/></button>}
        <button className="desk-launch" type="button" aria-label="快速收集" title="快速收集 (⌘ / Ctrl J)" onClick={capture}><Plus/><span>收集</span></button>
        <button className="mobile-search" aria-label="搜索与命令" type="button" onClick={onSearch}><Search /></button>
        <time className="v hide-xs" dateTime={date}>{date}</time>
        <time className="v topbar-clock" dateTime={clock}>{clock}</time>
        <i className="vsep" />
        <button
          type="button"
          className="topbar-theme"
          onClick={() => {
            if (document.startViewTransition && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
              document.startViewTransition(() => flushSync(onToggleTheme));
            } else {
              onToggleTheme();
            }
          }}
          aria-label={theme === "dark" ? "切换到明亮模式" : "切换到深色模式"}
          title={theme === "dark" ? "切换到明亮模式" : "切换到深色模式"}
        >
          <span key={theme} className="topbar-theme-ic" aria-hidden="true">
            {theme === "dark" ? <Sun /> : <Moon />}
          </span>
          <span className="topbar-theme-txt">{theme === "dark" ? "明亮" : "深色"}</span>
        </button>
      </div>
    </header>
  );
}

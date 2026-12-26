import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { MenuOutlined } from "@ant-design/icons";
import type { ThemeMode } from "../../hooks/useTheme";

/**
 * 顶栏：面包屑 + 元信息 + 主题切换 + 实时时钟
 * 窄屏显示汉堡按钮（<1024），元信息按断点逐级隐藏。
 */
export function TopBar({
  title,
  onMenu,
  theme,
  onToggleTheme,
}: {
  title: string;
  onMenu: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
}) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const p = (n: number) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
  const clock = `${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`;

  // ISO 周数
  const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);

  // 一年中的第几天
  const start = new Date(now.getFullYear(), 0, 0);
  const doy = Math.floor((now.getTime() - start.getTime()) / 86400000);
  const total = new Date(now.getFullYear(), 11, 31).getDate() === 31 && now.getFullYear() % 4 === 0 ? 366 : 365;

  return (
    <header className="topbar">
      <button type="button" className="topbar-burger" onClick={onMenu} aria-label="打开导航">
        <MenuOutlined style={{ fontSize: 13 }} />
      </button>
      <div className="topbar-crumb">
        <span className="topbar-brand">LIFE·OS</span> <span style={{ margin: "0 8px", color: "var(--text-4)" }}>/</span> <b>{title}</b>
      </div>
      <div className="topbar-meta">
        <span className="hide-xs">
          <span className="k">DATE</span>
          <span className="v">{date}</span>
        </span>
        <i className="vsep hide-xs" />
        <span className="hide-sm">
          <span className="k">WEEK</span>
          <span className="v">W{week}</span>
        </span>
        <i className="vsep hide-sm" />
        <span className="hide-sm">
          <span className="k">DOY</span>
          <span className="v">
            {doy}/{total}
          </span>
        </span>
        <i className="vsep hide-sm" />
        <span>
          <span className="k">TIME</span>
          <span className="v topbar-clock">{clock}</span>
        </span>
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
            {theme === "dark" ? "☀" : "☾"}
          </span>
          <span className="topbar-theme-txt">{theme === "dark" ? "明亮" : "深色"}</span>
        </button>
      </div>
    </header>
  );
}

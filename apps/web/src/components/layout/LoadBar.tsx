import { useEffect, useRef, useState } from "react";
import { useIsFetching } from "@tanstack/react-query";

/**
 * 顶部加载进度条。
 *
 * active = 路由切换中（目标页的懒加载代码还没就绪）；
 * 再并上 React Query 的在途请求数（页面数据加载、变更后的刷新）。
 *
 * 节奏：延迟 60ms 才出现（极快的请求不打扰）→ 先快后慢逼近 92% →
 * 全部就绪后补到 100% → 淡出。至少停留 260ms，避免一闪而过像是闪烁。
 */
export function LoadBar({ active, title }: { active: boolean; title: string }) {
  const fetching = useIsFetching({ type: "active" });
  const on = active || fetching > 0;
  const [phase, setPhase] = useState<"hidden" | "run" | "done">("hidden");
  const [pct, setPct] = useState(0);
  const shownAt = useRef(0);

  // 显隐状态机
  useEffect(() => {
    if (on) {
      if (phase === "run") return;
      const t = setTimeout(() => {
        shownAt.current = Date.now();
        setPct(14);
        setPhase("run");
      }, 60);
      return () => clearTimeout(t);
    }
    if (phase === "run") {
      const wait = Math.max(0, 260 - (Date.now() - shownAt.current));
      const t = setTimeout(() => {
        setPct(100);
        setPhase("done");
      }, wait);
      return () => clearTimeout(t);
    }
    if (phase === "done") {
      const t = setTimeout(() => {
        setPhase("hidden");
        setPct(0);
      }, 260);
      return () => clearTimeout(t);
    }
  }, [on, phase]);

  // 运行中：先快后慢地逼近 92%，留出"还没完"的余量
  useEffect(() => {
    if (phase !== "run") return;
    const started = Date.now();
    const id = setInterval(() => {
      const t = (Date.now() - started) / 1000;
      setPct(Math.min(92, 14 + 72 * (1 - Math.exp(-t * 2.4))));
    }, 90);
    return () => clearInterval(id);
  }, [phase]);

  return (
    <div className={`loadbar ${phase === "hidden" ? "" : `is-${phase}`}`} role="status">
      <i style={{ width: `${pct}%` }} />
      {phase === "run" && on && (
        <span className="loadbar-tag">{active ? `打开${title}…` : `读取数据 · ${fetching} 项进行中`}</span>
      )}
    </div>
  );
}

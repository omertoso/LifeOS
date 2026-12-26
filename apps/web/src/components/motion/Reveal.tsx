import { createElement, useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** 内容默认可见。提前一小段距离触发入场，离屏组件无需定时器或逐帧测量。 */
export function useReveal<T extends HTMLElement = HTMLDivElement>(options?: {
  threshold?: number;
  rootMargin?: string;
  immediate?: boolean;
}) {
  const threshold = options?.threshold ?? 0;
  const rootMargin = options?.rootMargin ?? "0px 0px 64px";
  const [shown, setShown] = useState(options?.immediate ?? false);
  const watch = useRef<IntersectionObserver | null>(null);
  const ref = useCallback((el: T | null) => {
    watch.current?.disconnect();
    watch.current = null;
    if (!el || shown) return;
    if (!window.IntersectionObserver || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setShown(true);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        setShown(true);
      }
    }, { threshold, rootMargin });
    observer.observe(el);
    watch.current = observer;
  }, [rootMargin, threshold, shown]);

  return { ref, shown };
}

/** 卡片换序时复用同一个 DOM 节点，按前后位置差平移，不影响布局和焦点。 */
export function useCardGrid(ids: number[]) {
  const { ref: reveal, className } = useStagger<HTMLDivElement>();
  const grid = useRef<HTMLDivElement | null>(null);
  const previous = useRef(new Map<HTMLElement, { x: number; y: number }>());
  const ref = useCallback((el: HTMLDivElement | null) => {
    grid.current = el;
    reveal(el);
  }, [reveal]);
  const order = ids.join(",");
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el || !HTMLElement.prototype.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      previous.current.clear();
      return;
    }
    const next = new Map<HTMLElement, { x: number; y: number }>();
    const moves = [];
    for (const item of el.children) {
      if (!(item instanceof HTMLElement)) continue;
      const x = item.offsetLeft;
      const y = item.offsetTop;
      next.set(item, { x, y });
      const last = previous.current.get(item);
      if (last && (last.x !== x || last.y !== y) && moves.length < 24) {
        moves.push({ item, dx: last.x - x, dy: last.y - y });
      }
    }
    previous.current = next;
    const animations = moves.map(({ item, dx, dy }) => item.animate(
      [{ translate: `${dx}px ${dy}px` }, { translate: "0 0" }],
      { duration: 290, easing: "cubic-bezier(.2,.75,.25,1)" },
    ));
    return () => animations.forEach(animation => animation.cancel());
  }, [order]);
  return { ref, className };
}

/**
 * 依次延迟入场：容器进入视口后，is-in 加到容器上，
 * 子元素按 nth-child 递增延迟（见 styles/motion.css 的 .stagger）。
 */
export function useStagger<T extends HTMLElement = HTMLDivElement>() {
  const { ref, shown } = useReveal<T>({ threshold: 0.05 });
  return { ref, shown, className: shown ? "stagger is-in" : "stagger" };
}

/**
 * 滚动容器内的进度条：进入视口后把 is-ready 加到 .bar-fill 上，
 * 让 transform 从 scaleX(0) 过渡到 scaleX(var(--w))。
 */
export function useBarReveal<T extends HTMLElement = HTMLDivElement>() {
  const { ref, shown } = useReveal<T>({ threshold: 0.2 });
  return { ref, shown };
}

interface RevealProps {
  children: ReactNode;
  /** 入场延迟（毫秒），用于同屏多模块错峰 */
  delay?: number;
  className?: string;
  as?: "div" | "section" | "article";
}

/** 入场容器：折叠展开 + 透明度；内部 .stagger / .bar-fill 需自行用 useStagger / useBarReveal */
export function Reveal({ children, delay = 0, className = "", as: tag = "div" }: RevealProps) {
  const { ref, shown } = useReveal<HTMLDivElement>();
  // 联合标签类型直接写 JSX 会报 ref 类型不兼容，用 createElement 统一构造
  return createElement(
    tag,
    {
      ref,
      className: `reveal ${shown ? "is-in" : ""} ${className}`.trim(),
      style: delay ? ({ "--delay": `${delay}ms` } as React.CSSProperties) : undefined,
    },
    children,
  );
}

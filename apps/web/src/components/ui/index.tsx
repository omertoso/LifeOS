import { forwardRef, useLayoutEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { useReveal } from "../motion/Reveal";

/* ═══════════════════════════════════════════════════════════
   基础组件库 —— 全部走 styles/ 的 token，不含硬编码色值
   ═══════════════════════════════════════════════════════════ */

/* ───────── Panel：角切 + 头部色条 ───────── */
export function Panel({
  no,
  icon,
  title,
  count,
  more,
  onMore,
  extra,
  children,
  className = "",
  bodyClassName = "",
  delay = 0,
}: {
  /** 区块编号（真实顺序，不为氛围造号） */
  no?: string;
  icon?: ReactNode;
  title: string;
  count?: ReactNode;
  /** 头部右侧的控件（视图切换等），排在计数之后 */
  more?: string;
  onMore?: () => void;
  extra?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  delay?: number;
}) {
  const { ref, shown } = useReveal<HTMLElement>();
  return (
    <section
      ref={ref}
      className={`panel reveal ${shown ? "is-in" : ""} ${className}`.trim()}
      style={delay ? ({ "--delay": `${delay}ms` } as React.CSSProperties) : undefined}
    >
      <header className="panel-head">
        {icon && <span className="panel-icon" aria-hidden="true">{icon}</span>}
        {no && <span className="panel-no">{no}</span>}
        <h2 className="panel-title">{title}</h2>
        {count != null && <span className="panel-count">{count}</span>}
        {extra && <span className={`panel-extra ${count == null ? "is-solo" : ""}`.trim()}>{extra}</span>}
        {more && (
          <button type="button" className="panel-more" onClick={onMore}>
            {more} <span className="more-arrow" aria-hidden="true">→</span>
          </button>
        )}
      </header>
      <div className={`panel-body ${bodyClassName}`.trim()}>{children}</div>
    </section>
  );
}

/* ───────── Kpi：主值 + 上下文 + 元信息 ───────── */
export function Kpi({
  no,
  label,
  value,
  unit,
  foot,
  delay = 0,
}: {
  no?: string;
  label: string;
  value: ReactNode;
  unit?: string;
  foot?: ReactNode;
  delay?: number;
}) {
  const { ref, shown } = useReveal<HTMLDivElement>();
  return (
    <div
      ref={ref}
      className={`kpi reveal ${shown ? "is-in" : ""}`}
      style={delay ? ({ "--delay": `${delay}ms` } as React.CSSProperties) : undefined}
    >
      <div className="kpi-label">
        {label}
        {no && <b>{no}</b>}
      </div>
      <div className="kpi-value">
        {value}
        {unit && <small>{unit}</small>}
      </div>
      {foot && <div className="kpi-foot">{foot}</div>}
    </div>
  );
}

/* ───────── Chip：语义标签 ───────── */
export type ChipTone = "default" | "yellow" | "orange" | "lime" | "blue" | "green" | "red";

export function Chip({ tone = "default", children }: { tone?: ChipTone; children: ReactNode }) {
  return <span className={tone === "default" ? "chip" : `chip chip--${tone}`}>{children}</span>;
}

/* ───────── Bar：灰轨 + 填充（完成度用黄，量值用蓝） ───────── */
export function Bar({
  /** 0–1 的比例 */
  value,
  tone = "yellow",
  thick = false,
  className = "",
}: {
  value: number;
  tone?: "yellow" | "blue";
  thick?: boolean;
  className?: string;
}) {
  const pct = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  const { ref, shown } = useReveal<HTMLDivElement>({ threshold: 0.2 });
  return (
    <div
      ref={ref}
      className={`bar ${tone === "blue" ? "bar--blue" : ""} ${thick ? "bar--thick" : ""} ${className}`.trim()}
    >
      <i className={`bar-fill ${shown ? "is-ready" : ""}`} style={{ "--w": pct } as React.CSSProperties} />
    </div>
  );
}

/* ───────── SegBar：分段轨道 ───────── */
export function SegBar({ segments, filled }: { segments?: number; filled: number }) {
  const n = segments ?? 10;
  return (
    <div className="seg">
      {Array.from({ length: n }, (_, i) => (
        <i key={i} className={i < filled ? "f" : undefined} style={{ "--step": i } as React.CSSProperties} />
      ))}
    </div>
  );
}

/** 按百分比算分段填充数 */
export function segFilled(percent: number, segments = 10): number {
  return Math.round((Math.max(0, Math.min(100, percent)) / 100) * segments);
}

/* ───────── Sparkline：迷你走势 ───────── */
export function Sparkline({ points, tone = "muted" }: { points: number[]; tone?: "yellow" | "muted" | "orange" }) {
  if (points.length < 2) return null;
  const w = 48;
  const h = 14;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const pts = points
    .map((p, i) => {
      const x = (i / (points.length - 1)) * w;
      const y = h - 1 - ((p - min) / span) * (h - 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const stroke = tone === "yellow" ? "var(--yellow)" : tone === "orange" ? "var(--orange)" : "var(--text-3)";
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} fill="none" aria-hidden="true">
      <polyline className="chart-line" pathLength={1} points={pts} stroke={stroke} strokeWidth="1.2" />
    </svg>
  );
}

/* ───────── Fields：档案式字段组 ───────── */
export function Fields({ children }: { children: ReactNode }) {
  return <div className="fields">{children}</div>;
}

export function Field({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: ReactNode;
  tone?: "default" | "yellow" | "orange" | "green";
}) {
  return (
    <div>
      <div className="field-k">{label}</div>
      <div className={`field-v ${tone === "default" ? "" : `field-v--${tone}`}`.trim()}>{value}</div>
    </div>
  );
}

/* ───────── KV：键值行 ───────── */
export function KV({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="kv">
      <span className="kv-k">{k}</span>
      <span className="kv-v">{children}</span>
    </div>
  );
}

/* ───────── Row：列表行 ───────── */
export function Row({
  idx,
  title,
  sub,
  right,
  children,
  tone = "default",
  done = false,
  onClick,
}: {
  idx?: string;
  title?: ReactNode;
  sub?: ReactNode;
  right?: ReactNode;
  children?: ReactNode;
  tone?: "default" | "orange";
  done?: boolean;
  onClick?: () => void;
}) {
  return (
    <div
      className={`row ${tone === "orange" ? "row--orange" : ""} ${done ? "is-done" : ""}`.trim()}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (event) => {
        if (event.currentTarget === event.target && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          onClick();
        }
      } : undefined}
    >
      {idx && <span className="row-idx">{idx}</span>}
      {title != null && (
        <div className="row-main">
          <div className="row-title">{title}</div>
          {sub && <div className="row-sub">{sub}</div>}
        </div>
      )}
      {children}
      {right != null && <span className="row-right">{right}</span>}
    </div>
  );
}

/* ───────── Checkbox ───────── */
export const Check = forwardRef<HTMLButtonElement, {
  checked: boolean;
  onChange: () => void;
  label?: string;
  busy?: boolean;
}>(function Check({ checked, onChange, label, busy }, ref) {
  return (
    <button
      type="button"
      ref={ref}
      disabled={busy}
      aria-busy={busy}
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      className={`cb ${checked ? "on" : ""}`}
      onClick={onChange}
    />
  );
});

/* ───────── Priority：几何区分，不占用语义色 ───────── */
export function Priority({ level }: { level: "high" | "normal" | "low" }) {
  const label = level === "high" ? "高" : level === "normal" ? "中" : "低";
  return (
    <span className={`pri pri--${level}`}>
      <i />
      {label}
    </span>
  );
}

/* ───────── Notice：通知菱形（橙色的职责） ───────── */
export function Notice({
  title,
  sub,
  right,
  children,
}: {
  title: string;
  sub?: string;
  right?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="notice reveal is-in">
      <i className="notice-diamond" />
      <div className="notice-main">
        <div className="notice-title">{title}</div>
        {sub && <div className="notice-sub">{sub}</div>}
        {children}
      </div>
      {right != null && <span className="notice-right">{right}</span>}
    </div>
  );
}

/* ───────── Empty / Loading ───────── */
export function EmptyState({ code = "NO DATA", children }: { code?: string; children: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-code">{code}</div>
      {children}
    </div>
  );
}

export function Loading({ label = "LOADING" }: { label?: string }) {
  return <div className="loading">{label}</div>;
}

/* ───────── Skeleton：加载占位 ─────────
   与真实内容同构的占位块：数据或页面代码还没到时先撑住版面，
   比"转圈 + LOADING"更早给出"页面结构已就位"的反馈，也避免内容到达时跳动。 */
export function Sk({ w = "100%", h = 12, className = "" }: { w?: number | string; h?: number | string; className?: string }) {
  return (
    <span className={`skeleton sk ${className}`.trim()} style={{ width: w, height: h }} aria-hidden="true" />
  );
}

/** 卡片网格骨架（目标 / 项目等卡片型页面） */
export function SkeletonCards({ count = 6, className = "" }: { count?: number; className?: string }) {
  return (
    <div className={`card-grid sk-cards ${className}`.trim()} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div className="card sk-card" key={i}>
          <Sk w={`${34 + ((i * 7) % 5) * 6}%`} h={15} />
          <Sk w="30%" h={22} className="sk-card-num" />
          <Sk w="100%" h={6} />
          <span className="sk-card-foot">
            <Sk w={64} h={11} />
            <Sk w={64} h={11} />
          </span>
        </div>
      ))}
    </div>
  );
}

/** 列表行骨架（任务 / 流水等列表型区块） */
export function SkeletonRows({ count = 6 }: { count?: number }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div className="row sk-row" key={i}>
          <span className="sk-cb" />
          <Sk w={`${62 - (i % 3) * 11}%`} h={13} />
          <Sk w={44} h={11} className="sk-row-right" />
        </div>
      ))}
    </div>
  );
}

/** 面板骨架：面板头 + 若干行（今日页等仪表盘区块） */
export function SkeletonPanel({ title = 96, rows = 3 }: { title?: number; rows?: number }) {
  return (
    <section className="panel" aria-hidden="true">
      <header className="panel-head">
        <Sk w={title} h={13} />
      </header>
      <SkeletonRows count={rows} />
    </section>
  );
}

/** 路由切换兜底：页头 + 区块（不知道具体页面时的通用形状） */
export function PageSkeleton({ shape = "cards" }: { shape?: "cards" | "rows" }) {
  return (
    <div aria-hidden="true">
      <div className="sk-head">
        <Sk w={72} h={10} />
        <Sk w={200} h={28} />
        <Sk w={260} h={12} />
      </div>
      {shape === "rows" ? (
        <section className="panel sk-cards">
          <SkeletonRows count={7} />
        </section>
      ) : (
        <SkeletonCards count={4} />
      )}
    </div>
  );
}

/* ───────── Buttons ───────── */
/**
 * 必须 forwardRef：AntD 的 Popconfirm / Popover / Dropdown / Tooltip 需要给
 * children 传 ref 来定位与对齐。若不透传，AntD 会回退到已废弃的 findDOMNode，
 * 在 StrictMode 下产生警告。
 */
export const Button = forwardRef<
  HTMLButtonElement,
  {
    children?: ReactNode;
    onClick?: ButtonHTMLAttributes<HTMLButtonElement>["onClick"];
    variant?: "primary" | "ghost" | "danger" | "icon";
    icon?: ReactNode;
    disabled?: boolean;
    type?: "button" | "submit";
    className?: string;
    ariaLabel?: string;
    title?: string;
    /** 紧凑尺寸：列表行内的内联操作 */
    size?: "sm";
  } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "type" | "disabled" | "className" | "title">
>(function Button(
  { children, onClick, variant = "ghost", icon, disabled, type = "button", className = "", ariaLabel, title, size, ...rest },
  ref,
) {
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      title={title}
      className={`btn btn--${variant} ${size === "sm" ? "btn--sm" : ""} ${className}`.trim()}
    >
      {variant === "primary" && <span className="btn-ic">{icon ?? "+"}</span>}
      {variant !== "primary" && icon}
      {children}
    </button>
  );
});

/* ───────── Segmented：分段筛选器 ───────── */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { label: string; value: T }[];
  onChange: (v: T) => void;
}) {
  const group = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const next = group.current?.querySelector<HTMLButtonElement>(".on");
    const last = previous.current;
    previous.current = next ?? null;
    if (!next || !last?.isConnected || next === last || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const indicator = next.querySelector("i");
    const dx = last.offsetLeft - next.offsetLeft;
    const scale = last.offsetWidth / next.offsetWidth;
    indicator?.animate?.([
      { transform: `translateX(${dx}px) scaleX(${scale})` },
      { transform: "none" },
    ], { duration: 190, easing: "cubic-bezier(.2,.85,.2,1)" });
  }, [value]);
  return (
    <div className="seg-ctl seg-switch" role="tablist" ref={group}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          className={value === o.value ? "on" : undefined}
          onClick={() => onChange(o.value)}
        >
          {value === o.value && <i aria-hidden="true" />}
          <span>{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/* ───────── CatList：分类占比条（量值用蓝） ───────── */
export function CatList({
  items,
}: {
  items: { name: string; amount: string; percent: number }[];
}) {
  const { ref, shown } = useReveal<HTMLDivElement>({ threshold: 0.2 });
  return (
    <div ref={ref} className="cat-list">
      {items.map((it, i) => (
        <div className="cat" key={it.name}>
          <span className="cat-name">{it.name}</span>
          <span className="cat-track">
            <i
              className={`bar-fill ${shown ? "is-ready" : ""}`}
              style={
                {
                  "--w": Math.max(0, Math.min(1, it.percent / 100)),
                  background: "var(--blue)",
                  transitionDelay: `${i * 60}ms`,
                } as React.CSSProperties
              }
            />
          </span>
          <span className="cat-amt">{it.amount}</span>
          <span className="cat-pct">{Math.round(it.percent)}%</span>
        </div>
      ))}
    </div>
  );
}

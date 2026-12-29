/** @type {import('tailwindcss').Config} */
/**
 * Tailwind 只作为布局工具（flex / grid / spacing / 响应式前缀）。
 * 视觉相关（颜色 / 圆角 / 阴影 / 边框）一律走 styles/ 下的 token 与组件类，
 * 因此这里把圆角与阴影默认收敛掉，避免误用造成风格漂移。
 */
export default {
  darkMode: ["selector", '[data-theme="dark"]'],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  corePlugins: {
    // 视觉由组件类接管，禁用容易误用的能力
    boxShadow: false,
    borderRadius: false,
  },
  theme: {
    extend: {
      colors: {
        // 语义色映射到 CSS 变量，页面里用 bg-surface / text-dim 这类名字
        bg: "var(--bg)",
        "bg-2": "var(--bg-2)",
        surface: "var(--surface)",
        "surface-2": "var(--surface-2)",
        "surface-3": "var(--surface-3)",
        line: "var(--line)",
        "line-2": "var(--line-2)",
        "line-3": "var(--line-3)",
        ink: "var(--text)",
        dim: "var(--text-2)",
        mute: "var(--text-3)",
        faint: "var(--text-4)",
        yellow: "var(--yellow)",
        orange: "var(--orange)",
        lime: "var(--lime)",
        signal: "var(--blue)",
        danger: "var(--red)",
        ok: "var(--green)",
      },
      fontFamily: {
        display: "var(--f-display)",
        sans: "var(--f-sans)",
        mono: "var(--f-mono)",
      },
      borderRadius: {
        none: "0",
        pill: "var(--radius-pill)",
      },
    },
  },
  plugins: [],
};

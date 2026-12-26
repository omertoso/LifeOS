/**
 * 主题运行时测试（Playwright）
 *
 * 守住截图里暴露的那类 bug：主题变量切了，但组件的文字色仍继承 AntD 默认值，
 * 导致浅色文字落在深色背景上（或反之）。静态检查发现不了，必须实测计算样式。
 *
 * 断言三类不变量：
 *   1. 对比度：每类文字与其实际背景的对比度 ≥ 4.5:1（WCAG AA 正文）
 *   2. 无残留：切换主题后，所有文字色必须与该主题的 token 一致，不残留上一主题色
 *   3. 主题状态：data-theme / localStorage / 按钮文案三者一致
 *
 * 运行：
 *   node scripts/test-theme.mjs [baseUrl]
 *   默认 http://localhost:5174，需先 pnpm dev
 *
 * playwright 未列为项目依赖时，可通过 PLAYWRIGHT_PATH 指定已安装的位置：
 *   PLAYWRIGHT_PATH=/path/to/node_modules/playwright node scripts/test-theme.mjs
 */
const BASE = process.argv[2] ?? "http://localhost:5174";

// 动态 import：允许从项目外部解析 playwright（ESM 不认 NODE_PATH）
let chromium;
try {
  ({ chromium } = await import(process.env.PLAYWRIGHT_PATH ?? "playwright"));
} catch {
  console.error(
    "找不到 playwright。请先安装：\n" +
      "  pnpm add -D playwright\n" +
      "或指定已有位置：\n" +
      "  PLAYWRIGHT_PATH=/path/to/node_modules/playwright node scripts/test-theme.mjs",
  );
  process.exit(2);
}
const ROUTES = [
  "/",
  "/tasks",
  "/calendar",
  "/habits",
  "/ledger",
  "/diary",
  "/contacts",
  "/health",
  "/monitors",
  "/goals",
  "/reading",
  "/projects",
  "/notes",
  "/renewals",
  "/leads",
  "/reports",
  "/backup",
];

/** 需要检查对比度的文字选择器 */
const TEXT_SELECTORS = [
  ".ant-app",
  ".page-title",
  ".panel-title",
  ".kpi-value",
  ".kpi-label",
  ".kpi-foot",
  ".card-title",
  ".row-title",
  ".row-sub",
  ".field-k",
  ".field-v",
  ".nav-item",
  ".side-name",
  ".side-sub",
  ".topbar-crumb",
  ".panel-count",
  ".cat-name",
  ".cat-amt",
  ".statusbar",
  ".btn--primary",
];

/** 每个主题期望的 token 文字色（与 styles/tokens.css 保持一致） */
const EXPECTED_TEXT = {
  dark: "rgb(240, 242, 243)",
  light: "rgb(22, 24, 26)",
};

let failures = 0;
const fail = (msg) => {
  console.error(`  ✗ ${msg}`);
  failures++;
};

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
});

/* ───────── 工具：解析颜色与对比度 ───────── */
function parseRgb(str) {
  const m = str.match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const p = m[1].split(",").map((s) => parseFloat(s.trim()));
  return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 };
}

function relLuminance({ r, g, b }) {
  const f = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrast(fg, bg) {
  // 半透明前景色先与背景合成，避免虚高对比度
  const a = fg.a ?? 1;
  const effFg = {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
  };
  const l1 = relLuminance(effFg);
  const l2 = relLuminance(bg);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

/** 沿祖先链找第一个不透明的背景色 */
const READ_STYLES = (selectors) => {
  const out = [];
  for (const sel of selectors) {
    const el = document.querySelector(sel);
    if (!el) continue;
    const cs = getComputedStyle(el);
    if (cs.color === "rgba(0, 0, 0, 0)" || cs.visibility === "hidden" || cs.display === "none") continue;

    // 向上找不透明背景
    let bg = null;
    let node = el;
    while (node && node !== document.documentElement) {
      const c = getComputedStyle(node).backgroundColor;
      const p = c.match(/rgba?\(([^)]+)\)/);
      if (p) {
        const parts = p[1].split(",").map((s) => parseFloat(s.trim()));
        const a = parts[3] ?? 1;
        if (a >= 0.95) {
          bg = `rgb(${parts[0]}, ${parts[1]}, ${parts[2]})`;
          break;
        }
      }
      node = node.parentElement;
    }
    out.push({ sel, color: cs.color, bg: bg ?? "rgb(22, 24, 26)" });
  }
  return out;
};

/* ───────── 主流程 ───────── */
for (const theme of ["dark", "light"]) {
  console.log(`\n════ 主题：${theme} ════`);
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });

  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.evaluate((t) => localStorage.setItem("lifeos.theme", t), theme);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(1600);

  /* 断言 3：主题状态一致 */
  const state = await page.evaluate(() => ({
    attr: document.documentElement.getAttribute("data-theme"),
    ls: localStorage.getItem("lifeos.theme"),
    btn: document.querySelector(".topbar-theme-txt")?.textContent?.trim(),
    varText: getComputedStyle(document.documentElement).getPropertyValue("--text").trim(),
  }));

  if (state.attr !== theme) fail(`data-theme 应为 ${theme}，实际 ${state.attr}`);
  if (state.ls !== theme) fail(`localStorage 应为 ${theme}，实际 ${state.ls}`);
  const expectBtn = theme === "dark" ? "明亮" : "深色";
  if (state.btn !== expectBtn) fail(`切换按钮文案应为「${expectBtn}」，实际「${state.btn}」`);
  console.log(`  ✓ 主题状态一致：data-theme=${state.attr} · 按钮「${state.btn}」`);

  /* 断言 1 + 2：逐页对比度与残留色 */
  let checked = 0;
  for (const route of ROUTES) {
    await page.goto(BASE + route, { waitUntil: "networkidle" });
    await page.waitForTimeout(900);

    const samples = await page.evaluate(READ_STYLES, TEXT_SELECTORS);
    for (const s of samples) {
      const fg = parseRgb(s.color);
      const bg = parseRgb(s.bg);
      if (!fg || !bg) continue;
      checked++;

      const ratio = contrast(fg, bg);
      if (ratio < 4.5) {
        fail(`${route} ${s.sel} 对比度 ${ratio.toFixed(2)}:1 < 4.5:1（前景 ${s.color} / 背景 ${s.bg}）`);
      }

      // 残留检测：正文类文字不应停留在另一主题的色值上
      const isBodyText = [".ant-app", ".page-title", ".panel-title", ".kpi-value", ".card-title", ".row-title", ".field-v"].includes(
        s.sel,
      );
      if (isBodyText && s.color !== EXPECTED_TEXT[theme]) {
        fail(`${route} ${s.sel} 文字色 ${s.color} 与 ${theme} 主题 token ${EXPECTED_TEXT[theme]} 不符（疑似残留或继承 AntD 默认色）`);
      }
    }
  }
  console.log(`  ✓ ${ROUTES.length} 个页面共检查 ${checked} 处文字对比度`);

  if (errors.length > 0) {
    errors.slice(0, 3).forEach((e) => fail(`控制台错误：${e.slice(0, 120)}`));
  } else {
    console.log("  ✓ 控制台零错误");
  }

  await page.close();
}

/* ───────── 断言：切换后不残留 ───────── */
console.log("\n════ 主题切换残留检查 ════");
const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForTimeout(1400);

// dark → light → dark 往返
const seq = [];
for (const t of ["light", "dark", "light"]) {
  await page.click(".topbar-theme");
  await page.waitForTimeout(700);
  seq.push(await page.evaluate(() => ({
    attr: document.documentElement.getAttribute("data-theme"),
    app: getComputedStyle(document.querySelector(".ant-app")).color,
    title: getComputedStyle(document.querySelector(".page-title")).color,
    field: getComputedStyle(document.querySelector(".field-v")).color,
    bodyBg: getComputedStyle(document.body).backgroundColor,
  })));
}

const expectSeq = [
  { attr: "light", text: EXPECTED_TEXT.light },
  { attr: "dark", text: EXPECTED_TEXT.dark },
  { attr: "light", text: EXPECTED_TEXT.light },
];

seq.forEach((s, i) => {
  const e = expectSeq[i];
  if (s.attr !== e.attr) fail(`第 ${i + 1} 次切换后 data-theme 应为 ${e.attr}，实际 ${s.attr}`);
  if (s.app !== e.text) fail(`第 ${i + 1} 次切换后 .ant-app 根文字色应为 ${e.text}，实际 ${s.app}`);
  if (s.title !== e.text) fail(`第 ${i + 1} 次切换后标题色应为 ${e.text}，实际 ${s.title}`);
  if (s.field !== e.text) fail(`第 ${i + 1} 次切换后首页收支数值色应为 ${e.text}，实际 ${s.field}`);
});
if (failures === 0) console.log("  ✓ 三次切换后文字色与背景均无残留");

console.log("\n════ 窄屏与减少动效 ════");
await page.emulateMedia({ reducedMotion: "reduce" });
await page.setViewportSize({ width: 360, height: 780 });
for (const route of ["/", "/tasks", "/projects", "/goals"]) {
  await page.goto(BASE + route, { waitUntil: "networkidle" });
  const state = await page.evaluate(() => ({
    overflow: [...document.querySelectorAll("html, #content, .page-head, .filter-bar, .today-board")].some(
      el => el.scrollWidth > el.clientWidth + 1,
    ),
    moving: document.getAnimations().filter(a => a.effect?.getTiming().duration > 1).length,
  }));
  if (state.overflow) fail(route + " 在 360px 下出现横向溢出");
  if (state.moving) fail(route + " 在减少动效下仍有 " + state.moving + " 个动画");
}
if (failures === 0) console.log("  ✓ 4 个页面无横向溢出，减少动效生效");
await browser.close();

console.log("\n" + "─".repeat(50));
if (failures > 0) {
  console.error(`失败 ${failures} 项\n`);
  process.exit(1);
}
console.log("主题运行时测试全部通过\n");

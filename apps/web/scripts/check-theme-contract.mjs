/**
 * 主题契约检查（静态）
 *
 * 守住两类回归：
 *   1. 颜色硬编码：styles/*.css 里不允许出现写死的 rgba/hex 颜色，
 *      否则深浅主题切换时必然有一边失效。
 *   2. 文字色继承：会被 浏览器 reset 注入默认色的元素，必须显式声明 color。
 *
 * 运行：node scripts/check-theme-contract.mjs
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const STYLES_DIR = join(dirname(fileURLToPath(import.meta.url)), "../src/styles");

/** 允许出现颜色的文件：只有 tokens.css 定义色板，其余必须引用变量 */
const COLOR_SOURCE_FILES = new Set(["tokens.css"]);

/** 必须显式声明 color 的选择器（会被 浏览器 reset 污染的标题与数值类） */
const REQUIRE_COLOR = [
  ".page-title",
  ".panel-title",
  ".kpi-value",
  ".card-title",
  ".drawer-sec-title",
  ".row-title",
  ".kv-v",
  ".field-v",
  ".tile-stat b",
];

/** 允许的硬编码白名单：语义明确、与主题无关的例外 */
const ALLOWLIST = [
  { pattern: /rgba\(0, 0, 0, 0\.6\)/, why: "tokens.css 的 --shadow-strong 深色默认值" },
  { pattern: /rgba\(22, 24, 26, 0\.22\)/, why: "tokens.css 的 --shadow-strong 浅色值" },
  { pattern: /#1a1206/, why: "警示菱形的斜纹底色（固定深色，非主题相关）" },
  { pattern: /rgba\(255, 230, 0, 0\.26\)/, why: "文字选中高亮，两个主题下都适用" },
  { pattern: /rgba\(255, 230, 0, 0\.045\)/, why: "日历今日格底色" },
];

let failures = 0;
const fail = (msg) => {
  console.error(`  ✗ ${msg}`);
  failures++;
};
const pass = (msg) => console.log(`  ✓ ${msg}`);

/* ───────── 检查 1：硬编码颜色 ───────── */
console.log("\n[1/2] 硬编码颜色扫描");
const files = readdirSync(STYLES_DIR).filter((f) => f.endsWith(".css"));
let hardcoded = 0;

for (const file of files) {
  if (COLOR_SOURCE_FILES.has(file)) continue;
  const lines = readFileSync(join(STYLES_DIR, file), "utf8").split("\n");

  lines.forEach((line, i) => {
    const trimmed = line.trim();
    if (trimmed.startsWith("*") || trimmed.startsWith("/*")) return;

    // 匹配 rgba(...) 或 #hex，排除 var(--x) 引用
    const hits = [...line.matchAll(/rgba?\([^)]*\)|#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0]);
    for (const hit of hits) {
      if (ALLOWLIST.some((a) => a.pattern.test(hit))) continue;
      hardcoded++;
      fail(`${file}:${i + 1} 硬编码 ${hit} → ${trimmed.slice(0, 70)}`);
    }
  });
}

if (hardcoded === 0) pass(`${files.length - COLOR_SOURCE_FILES.size} 个样式文件无硬编码颜色`);

/* ───────── 检查 2：文字色显式声明 ───────── */
console.log("\n[2/2] 文字色继承检查");
const allCss = files.map((f) => readFileSync(join(STYLES_DIR, f), "utf8")).join("\n");

for (const sel of REQUIRE_COLOR) {
  // 取出该选择器的规则块
  const escaped = sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(^|\\n)${escaped}\\s*\\{([^}]*)\\}`, "m");
  const m = allCss.match(re);

  if (!m) {
    fail(`${sel} 规则不存在`);
    continue;
  }
  if (!/\bcolor\s*:/.test(m[2])) {
    fail(`${sel} 未声明 color，会继承 浏览器 默认色`);
  } else {
    pass(`${sel} 已声明 color`);
  }
}

/* ───────── 汇总 ───────── */
console.log("\n" + "─".repeat(50));
if (failures > 0) {
  console.error(`失败 ${failures} 项\n`);
  process.exit(1);
}
console.log("主题契约检查全部通过\n");

/**
 * 内置信息源：解析器用固定报文，采集打在一次性实例上（会访问外网）。
 * 用法：node scripts/with-test-instance.mjs test-builtin-monitors.mjs
 */
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const apiRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { parseSgeLastPrice, parseUsdCny, parseHdd4tbUsdPerTb, cnyFor4tbDrive } = require(resolve(apiRoot, "dist/modules/monitors/builtin-sources.js"));

const BASE = process.argv[2] ?? "http://localhost:8199/api";
if (!process.env.LIFEOS_TEST_ALLOW_REAL && /:8100\b|:5174\b/.test(BASE)) {
  console.error("拒绝在日常实例上跑：本脚本会写入监控数据。\n改用：node scripts/with-test-instance.mjs test-builtin-monitors.mjs");
  process.exit(2);
}

let pass = 0;
let fail = 0;
const ok = (m) => { pass++; console.log(`  ✓ ${m}`); };
const ng = (m) => { fail++; console.log(`  ✗ ${m}`); };
const api = async (p, init) => {
  const r = await fetch(BASE + p, { ...init, headers: { "Content-Type": "application/json", connection: "close" } });
  const text = await r.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: r.status, body };
};

console.log("\n[解析] 固定报文，不访问外网");
const gold = parseSgeLastPrice({
  heyue: "Au99.99",
  delaystr: "2026年12月14日 02:29:54",
  times: ["20:00", "02:28", "02:29", "15:30"],
  data: [800, 797, 1, 787.99],
});
gold === 797 ? ok("黄金取 delaystr 之前的最后一笔，丢掉占位价") : ng(`黄金解析得到 ${gold}`);

const fx = parseUsdCny({ amount: 1, base: "USD", rates: { CNY: 6.6806 } });
fx === 6.6806 ? ok("汇率取 rates.CNY") : ng(`汇率解析得到 ${fx}`);

const hdd = parseHdd4tbUsdPerTb([
  JSON.stringify({ date: "2026-12-09", per_tier: { "4": 10 } }),
  JSON.stringify({ date: "2026-12-10", per_tier: { "4": 37.25 } }),
  "",
].join("\n"));
hdd === 37.25 ? ok("硬盘取最后一天的 4TB 档") : ng(`硬盘解析得到 ${hdd}`);
const yuan = cnyFor4tbDrive(31.25, 6.6806);
yuan === 835.08 ? ok("4TB 整盘按汇率换成人民币") : ng(`人民币换算得到 ${yuan}`);

console.log("\n[采集] 一次性实例上的内置源");
const catalog = await api("/monitors/builtins");
const keys = Array.isArray(catalog.body) ? catalog.body.map((s) => s.key) : [];
catalog.status === 200 && keys.includes("usd-cny") && keys.includes("gold-au9999") && keys.includes("hdd-4tb-usd-tb")
  ? ok(`清单 ${keys.join(", ")}`)
  : ng(`清单不对: ${catalog.status} ${JSON.stringify(catalog.body)}`);

const bad = await api("/monitors", {
  method: "POST",
  body: JSON.stringify({ name: "坏的内置源", source: "builtin", fetchPath: "nope" }),
});
bad.status === 400 ? ok("未知信息源被拒绝") : ng(`未知信息源应 400，得到 ${bad.status}`);

const ranges = {
  "usd-cny": [4, 12],
  "eur-cny": [4, 12],
  "jpy-cny": [0.01, 0.1],
  "hkd-cny": [0.4, 1.5],
  "gbp-cny": [5, 18],
  "btc-usd": [10000, 500000],
  "eth-usd": [100, 30000],
  "sol-usd": [1, 2000],
  "gold-au9999": [200, 2000],
  "hdd-4tb-usd-tb": [200, 8000],
};
const created = [];
for (const source of catalog.body ?? []) {
  const item = await api("/monitors", {
    method: "POST",
    body: JSON.stringify({
      name: `ft-${source.key}`,
      emoji: source.emoji,
      unit: source.unit,
      rule: "below",
      source: "builtin",
      fetchPath: source.key,
    }),
  });
  if (item.status !== 201 && item.status !== 200) {
    ng(`创建 ${source.key} 失败 ${item.status} ${JSON.stringify(item.body)}`);
    continue;
  }
  item.body?.source === "builtin" && item.body?.intervalMin === 1440 && item.body?.fetchUrl == null
    ? ok(`创建 ${source.name}，每天一次`)
    : ng(`创建字段不对 ${JSON.stringify(item.body)}`);
  created.push({ ...source, id: item.body.id });
}

for (const source of created) {
  const first = await api(`/monitors/${source.id}/fetch`, { method: "POST", body: "{}" });
  const [lo, hi] = ranges[source.key];
  const value = first.body?.value;
  first.body?.ok === true && first.body?.reused === false && value >= lo && value <= hi
    ? ok(`${source.name} 采到 ${value} ${source.unit}`)
    : ng(`${source.name} 采集失败 ${JSON.stringify(first.body)}`);

  const second = await api(`/monitors/${source.id}/fetch`, { method: "POST", body: "{}" });
  const history = await api(`/monitors/${source.id}/history?days=7`);
  const autos = (history.body?.samples ?? []).filter((s) => s.source === "auto");
  second.body?.ok === true && second.body?.reused === true && autos.length === 1
    ? ok(`${source.name} 当天不重复采集`)
    : ng(`${source.name} 重复采集 reused=${second.body?.reused} 自动点=${autos.length}`);
}

for (const source of created) {
  const removed = await api(`/monitors/${source.id}`, { method: "DELETE" });
  removed.body?.ok === true ? ok(`删除 ${source.name}`) : ng(`删除失败 ${source.key}`);
}

console.log(`\n${pass} 通过，${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);

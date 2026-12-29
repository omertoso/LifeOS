// 测试会写数据、改设置：默认指向一次性实例（scripts/with-test-instance.mjs 会自动起一个）
const BASE = process.argv[2] ?? "http://localhost:8199/api";
if (!process.env.LIFEOS_TEST_ALLOW_REAL && /:8100\b/.test(BASE)) {
  console.error("拒绝在 8100（日常开发实例，真实数据）上跑测试 —— 本脚本会写入数据。\n改用一次性实例：node scripts/with-test-instance.mjs <本脚本>\n确实要跑在真实库上：LIFEOS_TEST_ALLOW_REAL=1");
  process.exit(2);
}
const api = async (p) => {
  const r = await fetch(BASE + p);
  if (!r.ok) throw new Error(`${p} HTTP ${r.status}`);
  return r.json();
};
const stat = (arr) => {
  const s = [...arr].sort((a,b)=>a-b);
  return { min: s[0], p50: s[Math.floor(s.length*0.5)], p95: s[Math.floor(s.length*0.95)], max: s[s.length-1], avg: Math.round(arr.reduce((a,b)=>a+b,0)/arr.length) };
};
const ENDPOINTS = [
  ["/overview/today", "今日聚合"],
  ["/tasks?view=open", "任务列表"],
  ["/tasks/calendar", "任务日历"],
  ["/habits", "习惯"],
  ["/ledger?month=2026-12", "记账流水"],
  ["/ledger/summary?month=2026-12", "记账汇总"],
  ["/notes", "笔记"],
  ["/contacts", "联系人"],
  ["/goals", "目标"],
  ["/projects", "项目"],
  ["/monitors", "监控"],
  ["/health?days=120", "健康"],
  ["/reports?kind=weekly", "周报"],
  ["/search?q=LifeOS", "全局搜索"],
  ["/backup/export", "全量导出"],
];
console.log("=== 接口响应时间（各 20 次，ms）===");
const rows = [];
for (const [path, name] of ENDPOINTS) {
  const times = [];
  let payload = 0;
  for (let i = 0; i < 20; i++) {
    const t0 = performance.now();
    const data = await api(path);
    times.push(Math.round(performance.now() - t0));
    payload = JSON.stringify(data).length;
  }
  const s = stat(times);
  rows.push({ name, path, ...s, kb: Math.round(payload/1024) });
  console.log(`${name.padEnd(10)} p50:${String(s.p50).padStart(4)} p95:${String(s.p95).padStart(4)} max:${String(s.max).padStart(4)} avg:${String(s.avg).padStart(4)} | ${Math.round(payload/1024)}KB`);
}
const slow = rows.filter(r => r.p95 > 100);
console.log("\n=== p95 > 100ms 的接口 ===");
console.log(slow.length ? slow.map(r => `${r.name} p95=${r.p95}ms`).join(", ") : "无");

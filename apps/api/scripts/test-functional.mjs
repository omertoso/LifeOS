// 测试会写数据、改设置：默认指向一次性实例（scripts/with-test-instance.mjs 会自动起一个）
const BASE = process.argv[2] ?? "http://localhost:8199/api";
if (!process.env.LIFEOS_TEST_ALLOW_REAL && /:8100\b/.test(BASE)) {
  console.error("拒绝在 8100（日常开发实例，真实数据）上跑测试 —— 本脚本会写入数据。\n改用一次性实例：node scripts/with-test-instance.mjs <本脚本>\n确实要跑在真实库上：LIFEOS_TEST_ALLOW_REAL=1");
  process.exit(2);
}
let pass = 0, fail = 0;
const ok = (m) => { pass++; console.log(`  ✓ ${m}`); };
const ng = (m) => { fail++; console.log(`  ✗ ${m}`); };
const api = async (p, init) => {
  const r = await fetch(BASE + p, { ...init, headers: { "Content-Type": "application/json" } });
  if (!r.ok) throw new Error(`${p} HTTP ${r.status}: ${(await r.text()).slice(0,80)}`);
  return r.json();
};
const TS = Date.now();
// 与"今天"相关的断言按运行当天算，写死日期过一阵就会假失败
const pad = (n) => String(n).padStart(2, "0");
const now = new Date();
const TODAY = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const MONTH = TODAY.slice(0, 7);
// 生日落在 5 天后（14 天提醒窗口内）；用 2000 年保证 2 月 29 日也是合法日期
const bd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 5);
const BIRTHDAY = `2000-${pad(bd.getMonth() + 1)}-${pad(bd.getDate())}`;

console.log("\n[任务] CRUD + 完成切换 + 项目关联");
const proj = await api("/projects", { method: "POST", body: JSON.stringify({ name: `ft-proj-${TS}` }) });
const t = await api("/tasks", { method: "POST", body: JSON.stringify({ title: `ft-${TS}`, priority: "high", tag: "测试", dueDay: "2026-12-20", projectId: proj.id }) });
t.projectId === proj.id && t.project?.name === `ft-proj-${TS}` ? ok("创建并关联项目") : ng("项目关联失败");
const t2 = await api(`/tasks/${t.id}`, { method: "PATCH", body: JSON.stringify({ title: `ft2-${TS}` }) });
t2.title === `ft2-${TS}` ? ok("更新标题") : ng("更新失败");
const tg = await api(`/tasks/${t.id}/toggle`, { method: "POST" });
tg.doneAt ? ok("标记完成") : ng("标记完成失败");
const tg2 = await api(`/tasks/${t.id}/toggle`, { method: "POST" });
!tg2.doneAt ? ok("撤回完成") : ng("撤回失败");
const pj = await api("/projects");
const p = pj.find(x => x.id === proj.id);
p.taskOpen === 1 && p.taskTotal === 1 ? ok("项目统计未完成任务数正确") : ng(`项目统计错误: ${p.taskDone}/${p.taskTotal}`);

console.log("\n[日历] 跨年取数、项目联动与时间校验");
const reschedule = (path, body) => api(path, { method: "PATCH", body: JSON.stringify(body) });
const slot = { startMinute: 540, endMinute: 630 };
await reschedule(`/tasks/${t.id}`, { dueDay: "2027-01-01", ...slot });
const range = "?from=2026-12-28&to=2027-01-03";
const week = await api("/tasks/calendar" + range);
const timed = week.tasks.find(row => row.id === t.id);
timed?.startMinute === 540 && timed?.endMinute === 630 && timed?.project?.id === proj.id
  ? ok("跨年周视图带回时间段和项目") : ng("跨年周视图缺少任务时间或项目");
const moved = await reschedule(`/tasks/${t.id}`, { dueDay: TODAY });
moved.startMinute === 540 && moved.endMinute === 630 ? ok("仅改期保留时段") : ng("改期丢失时段");
const cleared = await reschedule(`/tasks/${t.id}`, { dueDay: null });
cleared.startMinute === null && cleared.endMinute === null ? ok("取消日期同时清除时段") : ng("无日期任务仍有时段");
const createEvent = body => api("/calendar-events", { method: "POST", body: JSON.stringify(body) });
const event = await createEvent({ title: "跨年会议", startDay: "2026-12-31", startMinute: 1425, endMinute: 1440 });
const oldEvent = await createEvent({ title: "上周会议", startDay: "2026-12-27" });
const trip = await createEvent({ title: "出行", startDay: "2026-12-27", endDay: "2026-12-28" });
const events = await api("/calendar-events" + range);
events.some(e => e.id === event.id && e.endMinute === 1440) && !events.some(e => e.id === oldEvent.id) && events.some(e => e.id === trip.id)
  ? ok("跨日事项、单日事项与午夜边界正确") : ng("日程范围过滤错误");
for (const [path, body, method = "POST"] of [
  ["/tasks", { title: "无日期", ...slot }],
  ["/tasks", { title: "时间不完整", dueDay: TODAY, startMinute: 0 }],
  ["/tasks", { title: "倒序时间", dueDay: TODAY, startMinute: 60, endMinute: 45 }],
  ["/calendar-events", { title: "超长", startDay: TODAY, startMinute: 0, endMinute: 1441 }],
  [`/calendar-events/${event.id}`, { endDay: "2027-01-01" }, "PATCH"],
  ["/tasks/calendar?from=2026-12-31&to=2026-12-01", undefined, "GET"],
]) {
  const response = await fetch(BASE + path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  response.status === 400 ? ok(`${method} ${path} 拒绝无效时间`) : ng(`应返回 400，实际 ${response.status}`);
}
for (const e of [event, oldEvent, trip]) await api("/calendar-events/" + e.id, { method: "DELETE" });

console.log("\n[习惯] 创建 + 打卡 + 取消 + 连击");
const h = await api("/habits", { method: "POST", body: JSON.stringify({ name: `ft-habit-${TS}`, cadence: "daily" }) });
const c1 = await api(`/habits/${h.id}/checks`, { method: "POST", body: "{}" });
c1.checked ? ok("打卡成功") : ng("打卡失败");
const hs = await api("/habits");
const hh = hs.find(x => x.id === h.id);
hh.checkedToday && hh.streak === 1 ? ok("打卡状态与连击数正确") : ng(`状态错误 checked=${hh.checkedToday} streak=${hh.streak}`);
const c2 = await api(`/habits/${h.id}/checks`, { method: "POST", body: "{}" });
!c2.checked ? ok("取消打卡") : ng("取消失败");

console.log("\n[记账] 收入/支出 + 汇总 + 编辑");
const e1 = await api("/ledger", { method: "POST", body: JSON.stringify({ kind: "expense", amount: 100.5, category: "餐饮", day: TODAY, projectId: proj.id }) });
e1.cents === 10050 ? ok("金额元→分转换正确 (100.5 → 10050)") : ng(`金额转换错误: ${e1.cents}`);
const e2 = await api(`/ledger/${e1.id}`, { method: "PATCH", body: JSON.stringify({ amount: 200.25 }) });
e2.cents === 20025 ? ok("编辑金额正确 (200.25 → 20025)") : ng(`编辑错误: ${e2.cents}`);
const sum = await api(`/ledger/summary?month=${MONTH}`);
sum.byCategory.length > 0 ? ok(`分类汇总 ${sum.byCategory.length} 类`) : ng("分类汇总为空");
sum.trend.length === 6 ? ok("近 6 月趋势") : ng("趋势数据不足");

console.log("\n[笔记] 收件箱 + 沉淀 + 检索");
const n = await api("/notes", { method: "POST", body: JSON.stringify({ title: `ft-note-${TS}`, body: "测试内容 LifeOS", tags: "测试,自动化" }) });
n.inbox ? ok("新建进收件箱") : ng("收件箱状态错误");
const st = await api(`/notes/${n.id}/settle`, { method: "POST" });
!st.inbox ? ok("沉淀归档") : ng("沉淀失败");
const found = await api(`/notes?q=ft-note-${TS}`);
found.length >= 1 ? ok("全文检索命中") : ng("检索未命中");

console.log("\n[联系人] 创建 + 互动 + 生日/联系提醒");
const c = await api("/contacts", { method: "POST", body: JSON.stringify({ name: `ft-c-${TS}`, relation: "朋友", birthday: BIRTHDAY, contactFreqDays: 30 }) });
const it = await api(`/contacts/${c.id}/interactions`, { method: "POST", body: JSON.stringify({ kind: "见面", summary: "测试互动" }) });
it.id ? ok("记录互动") : ng("互动记录失败");
const det = await api(`/contacts/${c.id}`);
det.interactions.length === 1 && det.contact.lastContactDay ? ok("互动后最近联系日更新") : ng("最近联系日未更新");
const rem = await api("/contacts/reminders");
rem.birthdays.some(x => x.id === c.id) ? ok(`生日提醒命中（${BIRTHDAY.slice(5)} 在 14 天内）`) : ng("生日提醒未命中");

console.log("\n[目标] 创建 + 推进 + 达成自动标记");
const g = await api("/goals", { method: "POST", body: JSON.stringify({ title: `ft-goal-${TS}`, targetValue: 3, unit: "次" }) });
const b1 = await api(`/goals/${g.id}/bump`, { method: "POST", body: JSON.stringify({ delta: 2 }) });
b1.progressValue === 2 && b1.stage === "active" ? ok("推进到 2/3") : ng("推进错误");
const b2 = await api(`/goals/${g.id}/bump`, { method: "POST", body: JSON.stringify({ delta: 1 }) });
b2.stage === "done" && b2.doneAt ? ok("达到目标自动标记 done") : ng("达成标记失败");

console.log("\n[到期提醒] 创建 + 周期顺延");
const rn = await api("/renewals", { method: "POST", body: JSON.stringify({ name: `ft-rn-${TS}`, category: "domain", dueDay: "2026-12-10", cycleDays: 365 }) });
const rd = await api(`/renewals/${rn.id}/renewed`, { method: "POST" });
rd.rolled && rd.dueDay === "2027-12-10" ? ok("续费后按周期顺延") : ng(`顺延错误: ${rd.dueDay}`);

console.log("\n[监控] 创建 + 手动记录 + 买入建议");
const m = await api("/monitors", { method: "POST", body: JSON.stringify({ name: `ft-mon-${TS}`, rule: "below", targetValue: 100, unit: "元" }) });
await api(`/monitors/${m.id}/samples`, { method: "POST", body: JSON.stringify({ value: 90 }) });
const ms = await api("/monitors");
const mm = ms.find(x => x.id === m.id);
mm.advice.signal === "buy" ? ok("低于目标价触发买入建议") : ng(`信号错误: ${mm.advice.signal}`);
mm.currentValue === 90 ? ok("当前值正确") : ng("当前值错误");

console.log("\n[健康] upsert + 自动换算");
const hl = await api(`/health/${TODAY}`, { method: "PUT", body: JSON.stringify({ weightKg: 72.4, exerciseMinutes: 45, sleepMinutes: 450 }) });
hl.weightKg === 72.4 && hl.weightGrams === 72400 ? ok("体重 kg→克 换算正确") : ng("换算错误");
const ov = await api("/overview/today");
ov.health.today?.exerciseMinutes === 45 ? ok("首页聚合健康数据") : ng("首页未聚合健康");
ov.health.weekExerciseMinutes >= 45 ? ok("本周运动累计") : ng("周运动累计错误");

console.log("\n[搜索] 跨表检索");
// 搜索关键词必须在清理前、且用本轮真实写入的内容（避免用已清理的标记）
const sr = await api(`/search?q=${encodeURIComponent(TS)}`);
sr.groups.length >= 3 ? ok(`跨表命中 ${sr.groups.length} 个分组`) : ng(`分组过少: ${sr.groups.length}`);
const empty = await api("/search?q=zzz不存在");
empty.total === 0 ? ok("无结果返回空") : ng("无结果应返回 0");

console.log("\n[周报] 聚合 + 复盘保存");
const rp = await api("/reports?kind=weekly");
rp.tasks && rp.habits && rp.ledger && rp.health ? ok("周报聚合四维齐全") : ng("周报字段缺失");
await api("/reports/reflection", { method: "POST", body: JSON.stringify({ periodKey: rp.periodKey, kind: "weekly", content: `ft 复盘 ${TS}` }) });
const rp2 = await api("/reports?kind=weekly");
rp2.reflection?.content?.includes(TS) ? ok("复盘保存并回读") : ng("复盘回读失败");

console.log("\n[备份] 设置 + 立即备份");
await api("/backup/setting", { method: "POST", body: JSON.stringify({ dir: "/tmp/lifeos-ft-backup", enabled: false, keepCount: 3 }) });
const run = await api("/backup/run", { method: "POST" });
run.ok && run.filePath ? ok(`备份写入 ${run.filePath}`) : ng(`备份失败: ${run.error}`);

console.log("\n[边界] 非法输入被拒");
const bad = async (p, body, label) => {
  try { await api(p, { method: "POST", body: JSON.stringify(body) }); ng(`${label} 未被拒绝`); }
  catch { ok(`${label} 被正确拒绝`); }
};
await bad("/tasks", { title: "" }, "空标题");
await bad("/tasks", { title: "x", dueDay: "2026-13-45" }, "非法日期");
await bad("/ledger", { kind: "expense", amount: -5, category: "餐饮" }, "负金额");
await bad("/goals", { title: "x", targetValue: 0 }, "零目标值");

console.log("\n[清理]");
for (const [p, id] of [["/tasks", t.id], ["/habits", h.id], ["/ledger", e1.id], ["/notes", n.id], ["/contacts", c.id], ["/goals", g.id], ["/renewals", rn.id], ["/monitors", m.id], ["/projects", proj.id]]) {
  try { await api(`${p}/${id}`, { method: "DELETE" }); } catch {}
}
await api(`/health/${TODAY}`, { method: "DELETE" }).catch(() => {});
ok("测试数据已清理");

console.log("\n" + "─".repeat(50));
console.log(`功能测试：通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail > 0 ? 1 : 0);

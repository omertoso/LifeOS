// 循环任务功能回归测试（在一次性实例上运行）
const BASE = process.argv[2] ?? "http://localhost:8199/api";
if (!process.env.LIFEOS_TEST_ALLOW_REAL && /:8100\b/.test(BASE)) {
  console.error("拒绝在 8100 上跑测试");
  process.exit(2);
}
let pass = 0;
let fail = 0;
const ok = (m) => { pass++; console.log(`  ✓ ${m}`); };
const ng = (m) => { fail++; console.log(`  ✗ ${m}`); };
const api = async (p, init) => {
  const r = await fetch(BASE + p, { ...init, headers: { "Content-Type": "application/json" } });
  if (!r.ok) throw new Error(`${p} HTTP ${r.status}: ${await r.text()}`);
  return r.json();
};
const pad = (n) => String(n).padStart(2, "0");
const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const add = (day, n) => {
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n);
  return fmt(dt);
};
const weekday = (day) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).getDay() || 7;
};
const firstOnOrAfter = (from, wd) => {
  let d = from;
  while (weekday(d) !== wd) d = add(d, 1);
  return d;
};
const now = new Date();
const TODAY = fmt(now);
const MONTH = TODAY.slice(0, 7);
const TS = Date.now();

console.log("\n[循环任务] 新建每周三 + 列表单条 + 日历展开");
const wed = firstOnOrAfter(TODAY, 3);
const weekly = await api("/tasks", {
  method: "POST",
  body: JSON.stringify({
    title: `recur-weekly-${TS}`,
    recurrence: { freq: "weekly", weekdays: [3], startDay: TODAY, endDay: null },
  }),
});
weekly.recurrence?.freq === "weekly" && weekly.dueDay === wed && weekly.recurrenceLabel === "每周三"
  ? ok("新建每周三任务，下一次执行日正确")
  : ng(`每周三规则错误: ${weekly.dueDay} label=${weekly.recurrenceLabel}`);
const list = await api("/tasks?view=open");
list.filter((t) => t.id === weekly.id).length === 1
  ? ok("任务列表只出现一条")
  : ng("列表中循环任务不是单条");
const cal = await api(`/tasks/calendar?month=${MONTH}`);
const calItems = cal.tasks.filter((t) => t.id === weekly.id);
calItems.length >= 1 && calItems.every((t) => t.occurrenceDay && t.recurrence)
  ? ok(`日历展开本月 ${calItems.length} 次执行`)
  : ng("日历未展开循环任务");
calItems.some((t) => t.dueDay === wed && t.occurrenceStatus === "planned")
  ? ok("日历包含下一次计划执行")
  : ng("日历缺少计划执行项");

console.log("\n[循环任务] 完成本次 / 跳过本次 / 历史记录");
const done = await api(`/tasks/${weekly.id}/toggle`, { method: "POST" });
const afterDone = add(wed, 7);
done.recurring && done.nextDueDay === afterDone && !done.doneAt
  ? ok(`完成本次后推进到 ${afterDone}`)
  : ng(`完成推进错误: ${JSON.stringify(done)}`);
let detail = await api(`/tasks/${weekly.id}`);
detail.occurrences?.some((o) => o.day === wed && o.status === "done") && detail.dueDay === afterDone
  ? ok("详情保留完成记录且截止日已推进")
  : ng("完成历史缺失或日期未推进");
const skipped = await api(`/tasks/${weekly.id}/skip`, { method: "POST" });
const afterSkip = add(afterDone, 7);
skipped.status === "skipped" && skipped.nextDueDay === afterSkip
  ? ok("跳过本次后推进到下一次")
  : ng(`跳过推进错误: ${JSON.stringify(skipped)}`);
detail = await api(`/tasks/${weekly.id}`);
detail.occurrences?.some((o) => o.day === afterDone && o.status === "skipped")
  ? ok("详情保留跳过记录")
  : ng("跳过历史缺失");

console.log("\n[循环任务] 每日 + 结束日 / 每月");
const daily = await api("/tasks", {
  method: "POST",
  body: JSON.stringify({
    title: `recur-daily-${TS}`,
    recurrence: { freq: "daily", startDay: TODAY, endDay: TODAY },
  }),
});
daily.dueDay === TODAY && daily.recurrence?.freq === "daily"
  ? ok("每日循环从今天开始")
  : ng(`每日循环错误: ${daily.dueDay}`);
const dailyDone = await api(`/tasks/${daily.id}/toggle`, { method: "POST" });
dailyDone.ended && dailyDone.nextDueDay === null && dailyDone.doneAt
  ? ok("最后一次完成即结束系列")
  : ng(`系列未结束: ${JSON.stringify(dailyDone)}`);
const openList = await api("/tasks?view=open");
!openList.some((t) => t.id === daily.id)
  ? ok("结束后不再出现在未完成列表")
  : ng("已结束循环仍在未完成列表");
const sameRule = await api(`/tasks/${daily.id}`, {
  method: "PATCH",
  body: JSON.stringify({ title: `recur-daily-renamed-${TS}`, recurrence: { freq: "daily", startDay: TODAY, endDay: TODAY } }),
});
sameRule.doneAt
  ? ok("原样保存已结束循环不会意外重新开启")
  : ng("原样保存把已结束循环重新开启了");

const MY = now.getFullYear() + 1;
const monthly = await api("/tasks", {
  method: "POST",
  body: JSON.stringify({
    title: `recur-monthly-${TS}`,
    recurrence: { freq: "monthly", monthDay: 31, startDay: `${MY}-01-01`, endDay: `${MY}-03-31` },
  }),
});
monthly.recurrence?.freq === "monthly" && monthly.recurrence?.monthDay === 31
  ? ok("每月 31 日规则已保存")
  : ng(`每月规则错误: ${JSON.stringify(monthly.recurrence)}`);
// 用日历验证短月：2 月按月末、3 月回到 31 日
const feb = await api(`/tasks/calendar?month=${MY}-02`);
const mar = await api(`/tasks/calendar?month=${MY}-03`);
feb.tasks.some((t) => t.id === monthly.id && t.dueDay === `${MY}-02-28`) &&
mar.tasks.some((t) => t.id === monthly.id && t.dueDay === `${MY}-03-31`)
  ? ok("每月 31 日：2 月落到 28 日，3 月回到 31 日")
  : ng("短月 / 长月展开错误");

console.log("\n[循环任务] 修改结束日重新开启");
const reopen = await api(`/tasks/${daily.id}`, {
  method: "PATCH",
  body: JSON.stringify({
    recurrence: { freq: "daily", startDay: TODAY, endDay: add(TODAY, 2) },
  }),
});
!reopen.doneAt && reopen.dueDay === add(TODAY, 1)
  ? ok("延长结束日后系列重新开启并排到下一次")
  : ng(`重新开启失败: ${JSON.stringify({ doneAt: reopen.doneAt, dueDay: reopen.dueDay })}`);

console.log("\n[循环任务] 校验与清理");
for (const [body, label] of [
  [{ title: "x", recurrence: { freq: "weekly", weekdays: [], startDay: TODAY } }, "每周未选星期"],
  [{ title: "x", recurrence: { freq: "monthly", startDay: TODAY } }, "每月未填日期"],
  [{ title: "x", recurrence: { freq: "daily", startDay: TODAY, endDay: add(TODAY, -1) } }, "结束日早于开始日"],
]) {
  const r = await fetch(`${BASE}/tasks`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  r.status === 400 ? ok(`拒绝${label}`) : ng(`${label} 未被拒绝（${r.status}）`);
}
await api(`/tasks/${weekly.id}`, { method: "DELETE" });
await api(`/tasks/${daily.id}`, { method: "DELETE" });
await api(`/tasks/${monthly.id}`, { method: "DELETE" });
ok("清理测试任务");

console.log(`\n循环任务测试：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);

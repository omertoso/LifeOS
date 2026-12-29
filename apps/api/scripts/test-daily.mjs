// 在空白临时库独立运行 node scripts/with-test-instance.mjs test-daily.mjs
import assert from "node:assert/strict";
import { localDay } from "@lifeos/shared";

const base = process.argv[2];
assert.match(base ?? "", /^http:\/\/localhost:\d+\/api$/);
assert.notEqual(new URL(base).port, "8100");
async function api(path, body, method = body ? "POST" : "GET") {
  const res = await fetch(base + path, {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  assert.ok(res.ok, `${method} ${path} 返回 ${res.status}`);
  return res.json();
}
const overview = () => api("/overview/today");
const now = new Date();
function day(offset) {
  const d = new Date(now);
  d.setDate(d.getDate() + offset);
  return localDay(d);
}
for (const path of ["/tasks", "/renewals", "/goals"]) {
  assert.equal((await api(path)).length, 0, path + " 必须使用空白测试库");
}

const important = await api("/tasks", { title: "今天的首要任务", priority: "high", dueDay: day(0) });
for (let i = 1; i <= 30; i++) {
  await api("/tasks", { title: "积压 " + i, priority: "low", dueDay: day(-1) });
}
const { tasks } = await overview();
assert.equal(tasks.overdueCount, 30);
assert.equal(tasks.dueToday,1);
assert.ok(tasks.topOpen.some(t => t.id === important.id), "#05 今天的高优先级任务被积压挤出");
assert.ok(tasks.topOpen.length <= 8);
console.log("#05 今日高优先级任务可见");

for (const days of [45, 60, 61]) {
  await api("/renewals", { name: "提前提醒 " + days, dueDay: day(days), remindDaysBefore: 60 });
}
const reminders = await api("/renewals");
assert.deepEqual(reminders.map(r => r.expiring), [true, true, false]);
assert.deepEqual((await overview()).lifeos.renewalsExpiring.map(r => r.id),
  reminders.filter(r => r.expiring).map(r => r.id), "#08 今日提醒和到期列表不一致");
console.log("#08 提前 60 天提醒窗口通过");

const kr = await api("/goals", { title: "本月精读", targetValue: 10 });
const path = "/goals/" + kr.id;
const patch = data => api(path, data, "PATCH");
const bump = delta => api(path + "/bump", { delta });
function check(goal, value, stage) {
  assert.equal(goal.progressValue, value);
  assert.equal(goal.stage, stage);
  if (stage === "done") assert.ok(Number.isFinite(Date.parse(goal.doneAt)));
  if (stage === "active") assert.equal(goal.doneAt, null);
}
check(await bump(5), 5, "active");
check(await patch({ targetValue: 4 }), 5, "done");
check(await patch({ targetValue: 10 }), 5, "active");
check(await patch({ progressValue: 10 }), 10, "done");
check(await patch({ progressValue: 9 }), 9, "active");
check(await bump(1), 10, "done");
check(await bump(-1), 9, "active");
check(await patch({ stage: "archived" }), 9, "archived");
check(await patch({ targetValue: 8 }), 9, "archived");
check(await patch({ progressValue: 7 }), 7, "archived");
assert.equal((await overview()).goals.some(g => g.id === kr.id), false);
console.log("#09 修改目标、手动进度、增减及归档通过");

let completedAt;
for (let attempt = 0; attempt < 2; attempt++) {
  await api("/tasks/bulk-update", { ids: [important.id], done: true });
  const stamp = (await api("/tasks")).find(t => t.id === important.id)?.doneAt;
  completedAt ??= stamp;
  assert.equal(stamp,completedAt);
  assert.ok(stamp, "#24 重复完成不能重新打开任务");
  const { tasks: current } = await overview();
  assert.equal(current.openCount, 30);
  assert.equal(current.doneToday, 1);
  assert.ok(!current.topOpen.some(t => t.id === important.id));
}
console.log("#24 重复提交完成状态通过");

for (const window of [1,30,365]) {
  for (const offset of [window,window+1]) {
    await api("/renewals", { name: "边界 " + window, dueDay: day(offset), remindDaysBefore: window });
  }
}
const shown = new Set((await overview()).lifeos.renewalsExpiring.map(r=>r.id));
for (const r of await api("/renewals")) {
  assert.equal(r.expiring,r.daysLeft<=r.remindDaysBefore);
  assert.equal(shown.has(r.id),r.expiring);
}
const extra = await api("/goals",{title:"超额",targetValue:1});
const result = await api("/goals/"+extra.id+"/bump",{delta:2});
check(result,2,"done");
console.log("提醒窗口边界与超额保留通过");

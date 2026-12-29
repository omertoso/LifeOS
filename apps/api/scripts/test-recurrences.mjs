import assert from "node:assert/strict";
import { basename, dirname } from "node:path";
import { localDay } from "@lifeos/shared";
import { PrismaService } from "../dist/prisma/prisma.service.js";
import { TaskRecurrenceScheduler } from "../dist/modules/tasks/task-recurrence.scheduler.js";

const [, , base, dbCopy] = process.argv;
assert.match(base, /^http:\/\/localhost:\d+\/api$/);
assert.notEqual(new URL(base).port, "8100");
assert.equal(basename(dbCopy), "test.db");
assert.match(basename(dirname(dbCopy)), /^lifeos-test-\d+$/);
const db = new PrismaService({datasourceUrl:`file:${dbCopy}`});
function dayAt(offset) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return localDay(date);
}
async function post(path, body) {
  const response = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  assert.ok(response.ok, path);
  return response.json();
}

try {
  assert.equal(await db.taskRecurrence.count(), 0);
  const fixture = { cadence: "daily", nextDay: dayAt(-10) };
  await post("/task-recurrences", { ...fixture, title: "旧规则补齐" });
  await post("/task-recurrences", { ...fixture, title: "只补最近一期", catchUp: "latest" });
  await post("/task-recurrences", { ...fixture, title: "跳过历史但保留当天", catchUp: "skip" });
  await post("/task-recurrences", { ...fixture, title: "跨过全部历史", catchUp: "skip", interval: 3 });
  const scheduler = new TaskRecurrenceScheduler(db);
  await scheduler.tick();
  await scheduler.tick();
  const tasks = await db.task.findMany({ orderBy: { dueDay: "asc" } });
  const dates = title => tasks.filter(task => task.title === title).map(task => task.dueDay);
  assert.deepEqual(dates("旧规则补齐"), Array.from({length:11}, (_, i) => dayAt(i - 10)));
  assert.deepEqual(dates("只补最近一期"), [dayAt(0)]);
  assert.deepEqual(dates("跳过历史但保留当天"), [dayAt(0)]);
  assert.deepEqual(dates("跨过全部历史"), []);
  assert((await db.taskRecurrence.findMany()).every(rule => rule.nextDay === dayAt(rule.interval === 3 ? 2 : 1)));
  await post("/task-recurrences", { title: "月末锚点", cadence: "monthly", nextDay: "2025-01-31", catchUp: "latest" });
  await scheduler.tick(new Date("2025-03-30T12:00:00"));
  const monthly = await db.task.findFirstOrThrow({ where: { title: "月末锚点" } });
  assert.equal(monthly.dueDay, "2025-02-28");
  assert.equal((await db.taskRecurrence.findFirstOrThrow({ where: { title: monthly.title } })).nextDay, "2025-03-31");
  const backup = await fetch(base + "/backup/export").then(response => response.json());
  const oldExport = structuredClone(backup.data);
  const original = oldExport.taskRecurrences.find(rule => rule.title === "旧规则补齐");
  delete original.catchUp;
  await post("/backup/restore", { mode: "merge", data: oldExport });
  assert.equal(await db.taskRecurrence.count(), 5);
  console.log("离线十天三种补偿策略、连续运行去重和旧版规则合并去重通过");
} finally {
  await db.$disconnect();
}

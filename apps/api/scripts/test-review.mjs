import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const base = process.argv[2];
assert.match(base, /^http:\/\/localhost:\d+\/api$/);
assert.notEqual(new URL(base).port, "8100");
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright");
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
const page = await browser.newPage({ serviceWorkers: "block" });
page.setDefaultTimeout(5000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const post = (path, data) =>
  fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
const read = async (path) => (await fetch(base + path)).json();
const press = (key) => page.keyboard.press(key),
  go = (path) => page.goto(new URL(path, base).href);
const wait = (s) => page.locator(s).first().waitFor();
const click = (name) => page.getByRole("button", { name, exact: true }).first().click();
async function create(path, data) {
  const res = await post(path, data);
  assert.ok(res.ok, path + " " + res.status);
  return res.json();
}
try {
  const project = await create("/projects", { name: "写作计划" });
  const task = await create("/tasks", { title: "整理反馈", projectId: project.id });
  const area = await create("/notes", { title: "创作", tags: "生活领域", projectId: project.id, inbox: false });
  const log = (started, seconds, complete = false) =>
    create("/workbench/focus", {
      taskId: task.id,
      started: started.toISOString(),
      seconds,
      notes: "不应写入报告的正文",
      next: "",
      complete,
    });
  const old = await log(new Date(2025, 11, 31, 23, 59, 59), 61);
  await log(new Date(2026, 0, 1, 0, 0, 0), 302);
  await create("/links", { sourceType: "note", sourceId: area.id, targetType: "note", targetId: old.id });
  const report = (kind, period) => read("/reports?kind=" + kind + (period ? "&period=" + period : ""));
  const dec = await report("monthly", "2025-12");
  assert.equal(dec.activity.seconds, 61);
  assert.equal(dec.activity.areas[0].seconds, 61);
  assert.equal(dec.activity.events[0].at, "2025-12-31T23:59:59");
  assert.equal((await report("monthly", "2026-01")).activity.seconds, 302);
  assert.equal((await report("weekly", "2026-W01")).activity.seconds, 363);
  await create("/notes", { title: "学习", tags: "生活领域", projectId: project.id, inbox: false });
  await log(new Date(), 130, true);
  const current = await report("weekly");
  assert.equal(current.activity.areas[0].id, -1);
  assert.equal(current.activity.seconds, 130);
  assert.equal(current.activity.events.filter((e) => e.kind === "task").length, 1);
  assert.ok(!JSON.stringify(current.activity).includes("不应写入"));
  const last = new Date(current.bounds.start + "T12:00:00");
  last.setDate(last.getDate() - 1);
  const priorDay = [
    last.getFullYear(),
    String(last.getMonth() + 1).padStart(2, "0"),
    String(last.getDate()).padStart(2, "0"),
  ].join("-");
  const prior = new Date(last);
  prior.setDate(last.getDate() - 3);
  const jan4 = new Date(prior.getFullYear(), 0, 4, 12);
  jan4.setDate(4 + 3 - ((jan4.getDay() + 6) % 7));
  const priorKey =
    prior.getFullYear() + "-W" + String(1 + Math.round((prior - jan4) / 604800000)).padStart(2, "0");
  const habit = await create("/habits", { name: "复述练习" });
  await create("/habits/" + habit.id + "/checks", { day: priorDay });
  const before = await report("weekly", priorKey);
  assert.equal(before.habits.checkCount, 1);
  assert(
    (
      await fetch(base + "/habits/" + habit.id, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived: true }),
      })
    ).ok,
  );
  const after = await report("weekly", priorKey);
  assert.equal(after.habits.checkCount, before.habits.checkCount);
  assert.equal(after.habits.items[0].archived, true);
  assert.equal((await report("weekly")).habits.items.length, 0);
  await go("/reports");
  await wait(".review-event");
  await click("上一周期");
  await wait('button[aria-label="下一周期"]:enabled');
  await page.getByText(/复述练习（已归档）1/).waitFor();
  await page.getByText(/逾期 · 期末未清/).click();
  await page.getByText(/期初积压 0 · 期内新增 0/).waitFor();
  await click("下一周期");
  await wait(".review-event");
  await page.getByRole("tab", { name: "专注", exact: true }).click();
  assert.equal(await page.locator(".review-event").count(), 1);
  const cite = page.locator(".review-event button");
  await cite.focus();
  await press("Enter");
  await press("Enter");
  const box = page.locator("main textarea");
  assert.match(await box.inputValue(), /整理反馈/);
  assert.equal((await box.inputValue()).split("\n").length, 1);
  await box.focus();
  await press("Control+s");
  await page.getByText("查看复盘笔记", { exact: false }).waitFor();
  const archived = (await read("/notes?view=reports")).find((n) => n.reportKey === "weekly/" + current.periodKey);
  assert.ok(archived.body.includes("跨领域共享") && archived.body.includes("整理反馈"));
  assert.doesNotMatch(archived.body, /收入 ¥|记录健康/);
  await page.setViewportSize({ width: 375, height: 812 });
  const summary = page.locator("summary").filter({ hasText: "归档预览" });
  await summary.focus();
  await press("Enter");
  const preview = page.getByLabel("归档正文");
  assert.equal(await preview.textContent(), archived.body);
  await page.getByRole("checkbox", { name: "财务" }).check();
  await page.getByRole("checkbox", { name: "健康" }).check();
  assert.match(await preview.textContent(), /收入 ¥/);
  assert.match(await preview.textContent(), /记录健康/);
  await click("工作模板");
  const work = await preview.textContent();
  assert.match(work, /整理反馈/);
  assert.doesNotMatch(work, /领域共享|收入 ¥|记录健康|习惯打卡|新增笔记/);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  const [download] = await Promise.all([page.waitForEvent("download"), click("导出复盘")]);
  const md = await readFile(await download.path(), "utf8");
  assert.ok(md.includes(work));
  assert.doesNotMatch(md, /收入 ¥|记录健康|习惯打卡|跨领域共享/);
  await Promise.all([
    page.waitForResponse((r) => r.url() === base + "/reports/reflection" && r.ok()),
    page.getByRole("button", { name: /同步到笔记/ }).click(),
  ]);
  const written = (await read("/notes?view=reports")).find((n) => n.id === archived.id);
  assert.equal(written.body, work);
  await page.getByRole("button", { name: "同步到笔记", disabled: false }).waitFor();
  await box.fill("本地草稿");
  await create("/reports/reflection", { kind: "weekly", periodKey: current.periodKey, content: "其他窗口" });
  await Promise.all([page.waitForResponse((r) => r.status() === 409), press("Control+s")]);
  await page.getByText(/原复盘已更新/).waitFor();
  assert.equal(await box.inputValue(), "本地草稿");
  assert.equal((await report("weekly")).reflection.content, "其他窗口");
  await click("月");
  await wait(".review-event");
  await page.setViewportSize({ width: 375, height: 812 });
  assert.ok(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        document.querySelector(".review-timeline").scrollWidth <=
          document.querySelector(".review-timeline").clientWidth + 1,
    ),
  );
  if (process.env.UI_DIR)
    await page.locator(".review-timeline").screenshot({ path: process.env.UI_DIR + "/review-mobile.png" });
  await go("/notes?note=" + archived.id);
  const disclosure = page.locator("summary").filter({ hasText: "复盘后记" });
  await disclosure.focus();
  await press("Enter");
  const comment = page.getByLabel("后记内容");
  await comment.fill("一个月后，先写假设再开始");
  const endpoint = "/notes/" + archived.id + "/afterwords";
  const [submitted] = await Promise.all([
    page.waitForRequest((r) => r.url() === base + endpoint && r.method() === "POST"),
    press("Control+s"),
  ]);
  await page.getByText(/复盘后记 · 1/).waitFor();
  const [item] = await read(endpoint);
  assert.match(item.createdAt, /^\d{4}-\d{2}-\d{2}/);
  assert.equal((await create(endpoint, submitted.postDataJSON())).id, item.id);
  assert.equal((await read(endpoint)).length, 1);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await create("/reports/reflection", { kind: "weekly", periodKey: current.periodKey, content: "重新同步的正文" });
  assert.equal((await post(endpoint, { ...submitted.postDataJSON(), text: "过期视图" })).status, 409);
  await comment.fill("这是一条过期草稿");
  await press("Control+s");
  await page.getByText("已核对新原文").waitFor();
  assert.equal(await comment.inputValue(), "这是一条过期草稿");
  assert.match(await page.locator("textarea.input--borderless").inputValue(), /重新同步的正文/);
  assert.equal((await read(endpoint)).length, 1);
  const rows = await read("/notes?view=reports");
  const postscript = rows.find((n) => n.id === item.id);
  assert.match(postscript.body, /一个月后，先写假设再开始/);
  assert.match(postscript.body, /其他窗口/);
  assert.doesNotMatch(postscript.body, /重新同步的正文/);
  assert.doesNotMatch(rows.find((n) => n.id === archived.id).body, /先写假设/);
  const overwrite = await fetch(base + "/notes/" + item.id, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ body: "误写" }),
  });
  assert.equal(overwrite.status, 409);
  await page
    .locator('a[href="/notes?note=' + item.id + '"]')
    .first()
    .click();
  await page.getByText(/后记与批注时的原文只读/).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
  const snap = await read("/backup/export");
  const original = snap.data.tasks[0];
  const stamp = (day) => new Date(day + "T12:00:00").toISOString();
  function add(id, dueDay, doneAt = null, created = "2025-02-01") {
    snap.data.tasks.push({ ...original, id, title: "边界 " + id, createdAt: stamp(created), dueDay, doneAt });
  }
  add(101, "2025-03-02");
  add(102, "2025-03-01", stamp("2025-03-04"));
  add(103, "2025-03-05", stamp("2025-03-06"));
  add(104, "2025-03-09");
  add(105, "2025-03-07", stamp("2025-03-07"));
  add(106, "2025-03-02", null, "2025-03-12");
  add(107, "2025-03-02", null, "2025-03-08");
  add(108, "2025-03-11");
  await create("/backup/restore", { data: snap.data, mode: "replace" });
  const period = () => report("weekly", "2025-W10");
  const initial = (await period()).tasks.backlog;
  assert.deepEqual(initial, { opening: 2, added: 3, closing: 3 });
  await create("/tasks/101/toggle", {});
  assert.deepEqual((await period()).tasks.backlog, initial);
  assert.equal((await report("weekly", "2025-W11")).tasks.backlog.opening, 3);
  console.log("期初积压、期内新增逾期、周日到期、跨周完成和期末未清验证通过");
  {
  const year = String(new Date().getFullYear());
  const annualGoal = await create("/goals", {
    title: "年度选编",
    outcome: { baseline: "起点", standard: "完成作品", minutes: 30 },
  });
  const outcomePath = "/goals/" + annualGoal.id + "/outcome";
  const [standard] = await read(outcomePath);
  const annualWork = await create(outcomePath, { kind: "work", version: standard.version, text: "私人作品正文" });
  await create("/reports/reflection", {kind:"yearly",periodKey:year,content:"私人年度复盘正文"});
  const index = await read("/reports/annual-decisions?year=" + year);
  assert.equal(index.find(row => row.id === annualWork.noteId)?.category, "作品");
  const selection = { year, ids: [annualWork.noteId], bodies: false, reflection: false };
  const summary = await create("/reports/annual-export", selection);
  assert.equal(summary.entries.length, 1);
  assert.equal(summary.entries[0].body, undefined);
  assert.equal(summary.reflection, null);
  const full = await create("/reports/annual-export", {...selection,bodies:true,reflection:true});
  assert.equal(full.entries[0].body, "私人作品正文");
  assert.equal(full.reflection, "私人年度复盘正文");
  assert.equal((await post("/reports/annual-export", {...selection,ids:[standard.id]})).status, 409);
  assert.equal((await read("/notes?include="+annualWork.noteId+"&q=missing-filter")).some(n=>n.id===annualWork.noteId),true);
  const annualAction = {kind:"yearly",periodKey:year,title:"回看作品",decision:"继续实践",dueDay:(Number(year)+1)+"-01-10",nextYearAction:true};
  assert.equal((await post("/reports/action", {...annualAction,dueDay:year+"-12-31"})).status, 400);
  const firstAction = await create("/reports/action", annualAction);
  assert.equal((await create("/reports/action", annualAction)).id, firstAction.id);
  assert.ok(Array.isArray((await read("/reports/annual-areas?year="+year)).rows));

  const page = await browser.newPage({viewport:{width:375,height:820},serviceWorkers:"block"});
  page.setDefaultTimeout(5000);
  const click = name => page.getByRole("button",{name,exact:true}).first().click();
  await page.goto(new URL("/reports",base).href);
  await click("年");
  await page.locator("summary").filter({hasText:"年度决策与转折点"}).click();
  const checkbox = page.getByRole("checkbox", {name:new RegExp("#"+annualWork.noteId+"$")}).first();
  await checkbox.focus();
  await page.keyboard.press("Space");
  await page.locator("summary").filter({hasText:"导出所选年度成果"}).click();
  await click("预览 Markdown");
  const preview = page.getByRole("textbox", {name:"实际导出的 Markdown"});
  await preview.waitFor();
  assert.doesNotMatch(await preview.inputValue(), /私人作品正文|私人年度复盘正文/);
  await preview.fill("# 只保留这一行\n");
  const [file] = await Promise.all([page.waitForEvent("download"),click("下载 .md")]);
  assert.equal(await readFile(await file.path(),"utf8"), "# 只保留这一行\n");
  console.log("年度选编范围、私密正文默认排除、预览与下载一致、筛选下原文可达、来年行动去重通过");
  }
  console.log("月界、跨年 ISO 周、跨领域去重、历史周期、纯键盘引用、知识库归档、并发保护和窄屏通过");
} finally {
  await browser.close();
}

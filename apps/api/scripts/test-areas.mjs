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
async function attach(type, title) {
  await click("关联" + type);
  await page.locator(".work-dialog [role=combobox]").click();
  await page.getByRole("option", { name: title, exact: true }).first().click();
  await click("建立关联");
  await page.locator(".work-dialog").waitFor({ state: "hidden" });
}
try {
  const p = await create("/projects", { name: "阅读计划" });
  const g = await create("/goals", { title: "读完十二本书", targetValue: 12, unit: "本", projectId: p.id });
  const n = await create("/notes", { title: "每周阅读复盘", body: "原始复盘正文", projectId: p.id, inbox: false });
  await create("/notes", { title: "无关", tags: "生活领域研究" });
  await go("/areas");
  await page.getByRole("button", { name: /新建领域/ }).click();
  await page.getByLabel("领域名称").fill("个人学习");
  await page.getByLabel("长期方向").fill("保持阅读与记录");
  await press("Control+Enter");
  await wait(".area-name");
  const [a, ...rest] = await read("/workbench/areas");
  assert.equal(rest.length, 0);
  assert.equal(a.inbox, false);
  const detail = () => read("/workbench/areas/" + a.id);
  await attach("项目", p.name);
  await wait(".area-row a[href='/goals?focus=" + g.id + "']");
  await wait(".area-row a[href='/notes?note=" + n.id + "']");
  await attach("知识", n.title);
  assert.equal((await detail()).notes.length, 1);
  assert.deepEqual((await detail()).notes[0].via, [p.id]);
  if (process.env.UI_DIR) await page.screenshot({ path: process.env.UI_DIR + "/areas.png" });
  await click("解除关联 " + n.title);
  await click("解除");
  await page.getByRole("button", { name: "解除关联 " + n.title }).waitFor({ state: "hidden" });
  assert.equal((await detail()).notes[0].linkId, null);
  await click("归档");
  await page.locator(".area-name").waitFor({ state: "hidden" });
  await page.getByRole("tab", { name: "已归档" }).click();
  await click("恢复");
  await wait(".area-row a[href='/projects/" + p.id + "']");
  await click("编辑");
  const title = "学习与积累".repeat(18);
  await page.getByLabel("领域名称").fill(title);
  await click("保存");
  await page.locator(".area-name", { hasText: title }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await wait(".area-row");
  assert.ok(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        document.querySelector(".areas").scrollWidth <= document.querySelector(".areas").clientWidth + 1,
    ),
  );
  const final = await read("/workbench/areas");
  assert.equal(final[0].body, a.body);
  assert.equal(final[0].archived, false);
  assert.equal((await detail()).goals.length, 1);
  for (let i = 0; i < 201; i++) await create("/notes", { title: "后续笔记 " + i, inbox: false });
  assert.ok(!(await read("/notes")).some((row) => row.id === n.id));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator(".area-row a[href='/notes?note=" + n.id + "']").click();
  await page.waitForFunction(
    () => Array.from(document.querySelectorAll("textarea")).some((el) => el.value === "原始复盘正文"),
    null,
    { timeout: 5000 },
  );
  const task = await create("/tasks", { title: "阅读练习", projectId: p.id });
  const log = (days, seconds) =>
    create("/workbench/focus", {
      taskId: task.id,
      started: new Date(Date.now() - days * 86400000 - 7200000).toISOString(),
      seconds,
      notes: "不回传正文",
      next: "",
      complete: false,
    });
  const session = await log(0, 1501);
  await log(12, 3600);
  await log(40, 60);
  await create("/links", { sourceType: "note", sourceId: a.id, targetType: "note", targetId: session.id });
  await create("/notes", { title: "格式已修改", tags: "专注记录", body: "自定义正文", projectId: p.id });
  const result = await detail();
  assert.equal(result.sessions.length, 3);
  assert.ok(!JSON.stringify(result.sessions).includes("不回传正文"));
  await go("/areas?area=" + a.id);
  await page.getByText("25 分 1 秒 · 1 次 · 按开始日统计").waitFor();
  await page.getByRole("tab", { name: "近 30 天" }).click();
  await page.getByText("1 小时 25 分 1 秒 · 2 次 · 按开始日统计").waitFor();
  await page.locator(".area-focus summary").focus();
  await press("Enter");
  await wait(".area-focus a[href='/notes?note=" + session.id + "']");
  assert.equal(await page.locator(".area-focus a").count(), 2);
  console.log("领域时间分配、跨期排除、重复关联去重和键盘追溯通过");
  assert.deepEqual(errors, []);
  console.log("areas: keyboard, aggregation, deduplication, unlink, archive, restore, rename and mobile passed");
} finally {
  await browser.close();
}

import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright");
const base = process.argv[2];
assert.match(base, /^http:\/\/localhost:\d+\/api$/);
assert.notEqual(new URL(base).port, "8100");
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
page.setDefaultTimeout(5000);
const errors = [];
page.on("pageerror", (err) => errors.push(err.message));
const press = (key) => page.keyboard.press(key);
const wait = (selector) => page.locator(selector).first().waitFor();
const read = (path) => fetch(base + path).then((r) => r.json());
try {
  await page.goto(new URL("/", base).href);
  await page.locator(".mobile-search").click();
  await wait(".work-dialog input:focus");
  await press("Escape");
  await page.locator(".work-dialog").waitFor({ state: "hidden" });
  await page.goto(new URL("/calendar?date=2027-01-06&view=week", base).href);
  await page.locator('.cw-hour[aria-label="2027-01-06 10:00 新建"]').press("Enter");
  await page.locator("input#title").fill("测试嵌套创建");
  for (const [id, word] of [
    ["projectId", "移动端工作台"],
    ["milestoneId", "联动验收"],
  ]) {
    await page.locator("input#" + id).press("Enter");
    await wait(".work-list .sel-add input");
    await press("Tab");
    await wait(".sel-add input:focus");
    await page.keyboard.insertText(word);
    await press("Enter");
    await page.waitForFunction(([id, word]) => document.getElementById(id)?.value === word, [id, word]);
  }
  await page.locator(".work-accept").click();
  await wait(".cw-block");
  const projects = await read("/projects");
  const project = await read("/projects/" + projects[0].id);
  assert.equal(project.tasks[0].milestoneId, project.milestones[0].id);
  assert.equal(project.tasks[0].startMinute, 600);
  console.log("手机搜索、日历、内联新建项目和里程碑通过");
  await page.route("**/api/projects", (r) => r.fulfill({ status: 503, json: {} }), { times: 2 });
  await page.goto(new URL("/projects", base).href);
  await page.getByRole("button", { name: "重试" }).click();
  const del = page.getByRole("button", { name: "归档或删除" }).first();
  await del.click();
  await page.getByRole("dialog", { name: /归档/ }).waitFor();
  await press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.equal((await read("/projects")).length, 1);
  await del.click();
  await page.getByRole("button", { name: "查看删除影响" }).click();
  const deleting = page.waitForResponse(response => response.request().method() === "DELETE" &&
    new URL(response.url()).pathname === "/api/projects/" + project.project.id);
  await page.getByRole("button", { name: "确认删除", exact: true }).click();
  assert((await deleting).ok());
  await page.getByRole("dialog", { name: /删除/ }).waitFor({ state: "hidden" });
  await del.waitFor({ state: "hidden" });
  assert.equal((await read("/projects")).length, 0);
  assert.equal((await read("/tasks"))[0].title, "测试嵌套创建");
  console.log("网络重试、取消删除、确认删除与解除关联通过");
  const { localDay } = await import("@lifeos/shared");
  for (const amount of [13, 38]) {
    const saved = await fetch(base + "/ledger", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "expense", amount, category: "餐饮", day: localDay() }),
    });
    assert(saved.ok);
  }
  await page.goto(new URL("/ledger", base).href);
  await wait(".recharts-bar-rectangle path");
  assert.equal(await page.locator(".ledger-grid tbody tr").count(), 2);
  const sort = page.getByRole("button", { name: "金额", exact: true });
  await sort.click();
  const first = page.locator(".ledger-grid tbody tr").first();
  const text = await first.innerText();
  await sort.click();
  assert.notEqual(await first.innerText(), text);
  assert.match(await page.locator("figure figcaption").innerText(), /51/);
  if (process.env.UI_DIR) await page.screenshot({ path: process.env.UI_DIR + "/entries.png" });
  console.log("移动端账本排序与收支图表合计通过");
  assert.deepEqual(errors, []);
} catch (e) {
  console.log(errors, await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 150)));
  if (process.env.UI_DIR) await page.screenshot({ path: process.env.UI_DIR + "/forms-error.png" });
  throw e;
} finally {
  await browser.close();
}

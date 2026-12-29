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
try {
  const p = await (await post("/projects", { name: "研究计划" })).json();
  await go("/projects/" + p.id);
  await wait(".project-heading");
  await press("Control+j");
  await wait(".work-dialog textarea:focus");
  await page.keyboard.insertText("查阅资料");
  await press("Enter");
  await page.locator(".work-dialog").waitFor({ state: "hidden" });
  await click("收集箱");
  await Promise.all([page.waitForResponse((r) => r.url() === base + "/workbench/organize"), click("转任务")]);
  const details = await read("/projects/" + p.id);
  assert.equal(details.tasks.length, 1);
  const t = details.tasks[0];
  assert.equal(t.title, "查阅资料");
  const notes = await read("/notes");
  assert.equal(notes[0].inbox, false);
  assert.equal((await post("/workbench/organize", { ids: [notes[0].id], action: "task" })).status, 409);
  assert.equal((await read("/tasks")).length, 1);
  console.log("收集、转任务、项目继承和重复提交通过");
  await go("/projects/" + p.id);
  await page.locator("[data-task-check]").first().focus();
  await press("f");
  await wait(".desk-clock:focus");
  if (process.env.UI_DIR) await page.screenshot({ path: process.env.UI_DIR + "/focus.png" });
  await press("Space");
  await wait('.desk-clock button:has-text("继续")');
  await press("j");
  await wait(".work-dialog textarea[placeholder^=记下]:focus");
  await page.keyboard.insertText("https://example.org/article");
  await press("Enter");
  await page.locator("textarea[placeholder^=记下]").waitFor({ state: "hidden" });
  await page.getByPlaceholder("工作笔记").fill("已整理初稿");
  await page.getByPlaceholder("下一步从哪里继续？").fill("补充资料");
  await press("Escape");
  await page.locator(".work-dialog").waitFor({ state: "hidden" });
  await page.getByRole("tab", { name: "看板" }).click();
  await page.getByPlaceholder("搜索任务").fill("查阅");
  await go("/");
  await page.locator(".desk-recent a").first().click();
  await wait(".kb-card");
  assert.equal(await page.getByPlaceholder("搜索任务").inputValue(), "查阅");
  await page.reload();
  await click("继续专注");
  await wait('.desk-clock button:has-text("继续")');
  assert.equal(await page.getByPlaceholder("工作笔记").inputValue(), "已整理初稿");
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url() === base + "/workbench/focus"),
    press("Control+Enter"),
  ]);
  assert(res.ok());
  const retry = await post("/workbench/focus", res.request().postDataJSON());
  assert(retry.ok);
  assert.equal((await read("/notes?tag=专注记录")).length, 1);
  assert.match((await read("/notes?tag=专注记录"))[0].body, /补充资料/);
  assert((await read("/tasks/" + t.id)).doneAt);
  assert.equal((await read("/notes?view=inbox"))[0].tags, "链接");
  assert.equal((await read("/links?type=task&id=" + t.id)).filter((n) => n.type === "note").length, 2);
  console.log("专注暂停、临时收集、刷新恢复、项目筛选、任务完成与笔记联动通过");
  await page.setViewportSize({ width: 390, height: 840 });
  await go("/inbox");
  await wait(".desk-entry");
  assert(await page.locator("main").evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  if (process.env.UI_DIR) await page.screenshot({ path: process.env.UI_DIR + "/inbox.png" });
  const { localDay } = await import("@lifeos/shared");
  const day = localDay();
  await go("/ledger");
  const csv =
    "ID,时间,分类,类型,金额,账单标记\n1," +
    day +
    ",餐饮,支出,25,\n2," +
    day +
    ",内部,转账,120,\n3," +
    day +
    ",其他,支出,75,不计收支";
  for (let i = 0; i < 2; i++) {
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url() === base + "/ledger/import"),
      page
        .locator("input[type=file]")
        .setInputFiles({ name: "money.csv", mimeType: "text/csv", buffer: Buffer.from(csv) }),
    ]);
    assert.deepEqual(await res.json(), { imported: 1 - i, updated: i, skipped: 2 });
  }
  await wait(".ledger-grid tbody tr");
  assert.equal((await read("/ledger")).length, 1);
  assert.equal((await read("/ledger"))[0].cents, 2500);
  await page.getByText("本机最近导入钱迹", { exact: false }).waitFor();
  console.log("钱迹 CSV 同单号更新，排除转账和不计收支通过");
  const incoming = await read("/notes?view=inbox");
  const fresh = await (await post("/notes", { title: "批量整理测试", body: "备注" })).json();
  const invalid = await post("/workbench/organize", { ids: [fresh.id, notes[0].id], action: "task" });
  assert.equal(invalid.status, 409);
  assert((await read("/notes?view=inbox")).some((n) => n.id === fresh.id));
  assert.equal((await read("/tasks")).length, 1);
  const batch = await post("/workbench/organize", {
    ids: [fresh.id, incoming[0].id],
    projectId: p.id,
    action: "archive",
  });
  assert(batch.ok);
  assert.equal((await read("/notes?view=inbox")).length, 0);
  assert((await read("/notes?view=project")).some((n) => n.id === fresh.id));
  console.log("批量归档、关联项目及批次冲突回滚通过");
  await go("/");
  await click("安排今日");
  await wait('input[aria-label="选择已有待办"]');
  await press("Escape");
  await page.locator(".work-dialog").waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
} catch (e) {
  console.error(page.url(), errors, await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120)));
  if (process.env.UI_DIR) await page.screenshot({ path: process.env.UI_DIR + "/desk-error.png" });
  throw e;
} finally {
  await browser.close();
}

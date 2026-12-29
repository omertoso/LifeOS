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
  const p = await create("/projects", { name: "研究与开发" });
  const other = await create("/projects", { name: "独立项目" });
  const n = await create("/notes", {
    title: "试运行结论",
    body: "完整测试记录",
    tags: "专注记录",
    projectId: p.id,
    inbox: false,
  });
  const external = await create("/notes", {
    title: "可复用资料",
    body: "独立资料内容",
    projectId: other.id,
    tags: "长专注记录，知识",
    inbox: false,
  });
  const path = "/workbench/wiki/" + p.id;
  assert((await read("/notes?view=personal")).some(note => note.id === n.id));
  assert((await read("/notes?view=project")).some(note => note.id === n.id));
  assert.deepEqual((await read("/notes?tag=" + encodeURIComponent("专注记录"))).map(note => note.id), [n.id]);
  assert.deepEqual((await read("/notes?tag=" + encodeURIComponent("知识"))).map(note => note.id), [external.id]);
  assert((await read("/notes?q=" + encodeURIComponent("记录"))).some(note => note.id === n.id));
  assert.equal((await fetch(base + path + "?note=" + external.id)).status, 404);
  await go("/projects/" + p.id);
  await page.getByRole("link", { name: "项目资料" }).click();
  await wait(".wiki-body");
  assert.equal(await page.locator(".wiki-body").innerText(), n.body);
  await click("新建文档");
  await page.getByRole("tab", { name: "决策", exact: true }).click();
  const title = page.getByLabel("文档标题");
  const body = page.getByLabel("文档正文");
  assert.ok((await body.inputValue()).includes("备选方案"));
  await title.fill("本地优先");
  await body.fill("采用离线写入，恢复连接后同步。");
  await press("Escape");
  await page.reload();
  await click("新建文档");
  assert.equal(await title.inputValue(), "本地优先");
  await press("Control+s");
  await page.locator(".wiki-reader h2", { hasText: "本地优先" }).waitFor();
  const data = await read(path);
  assert.equal(data.docs.length, 2);
  const entry = data.docs.find((d) => d.title === "本地优先");
  assert.equal(entry.tags, "决策");
  assert.ok(!("body" in entry));
  await click("编辑文档");
  await body.fill("本地存储优先，支持导出。");
  await click("保存");
  await page.locator(".wiki-body", { hasText: "支持导出" }).waitFor();
  await click("关联笔记");
  await page.locator(".wiki-options button", { hasText: external.title }).click();
  await page.locator(".wiki-body", { hasText: external.body }).waitFor();
  if (process.env.UI_DIR) await page.screenshot({ path: process.env.UI_DIR + "/wiki.png" });
  await click("移出项目");
  await click("解除关联");
  await page.locator(".wiki-reader h2", { hasText: "本地优先" }).waitFor();
  assert.equal((await read(path)).docs.length, 2);
  assert.equal((await read("/workbench/wiki/" + other.id + "?note=" + external.id)).body, external.body);
  const search = page.getByLabel("搜索项目文档");
  await search.fill("完整测试记录");
  await page.locator(".wiki-reader h2", { hasText: n.title }).waitFor();
  assert.equal(await page.locator(".wiki-options button").count(), 1);
  await search.fill("");
  await page.getByRole("tab", { name: "决策", exact: true }).click();
  await page.locator(".wiki-reader h2", { hasText: "本地优先" }).waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  assert.ok(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        document.querySelector(".wiki-layout").scrollWidth <=
          document.querySelector(".wiki-layout").clientWidth + 1,
    ),
  );
  await click("编辑文档");
  await body.fill("冲突草稿");
  const res = await fetch(base + "/notes/" + entry.id, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ body: "另一窗口已更新" }),
  });
  assert.ok(res.ok);
  await Promise.all([page.waitForResponse((r) => r.status() === 409), click("保存")]);
  assert.equal(await body.inputValue(), "冲突草稿");
  assert.equal((await read(path + "?note=" + entry.id)).body, "另一窗口已更新");
  await click("另存为副本");
  await page.locator(".wiki-reader h2", { hasText: "本地优先 · 副本" }).waitFor();
  assert.equal(await page.locator(".wiki-body").innerText(), "冲突草稿");
  assert.equal((await read(path + "?note=" + entry.id)).body, "另一窗口已更新");
  await page.getByRole("link", { name: /笔记原文/ }).click();
  await page.waitForFunction(
    () => Array.from(document.querySelectorAll("textarea")).some((t) => t.value === "冲突草稿"),
    null,
    { timeout: 5000 },
  );
  const backup = (await read("/backup/export")).data;
  const oldest = backup.notes.find(note => note.id === n.id);
  oldest.updatedAt = "2020-01-01T00:00:00.000Z";
  oldest.pinned = false;
  for (let index = 0; index < 201; index++) {
    const id = 10000 + index;
    backup.notes.push({ ...oldest, id, title:"后续项目文档 " + index, body:"", updatedAt:new Date().toISOString() });
    backup.entityLinks.push({id,sourceType:"note",sourceId:id,targetType:"project",targetId:p.id,relation:"related",
      createdAt:new Date().toISOString()});
  }
  await create("/backup/restore", { mode:"replace", data:backup });
  assert(!(await read("/notes")).some(note => note.id === n.id));
  assert((await read(path)).docs.findIndex(note => note.id === n.id) >= 201);
  await go("/projects/" + p.id + "/wiki?note=" + n.id);
  await page.locator(".wiki-body", {hasText:n.body}).waitFor();
  await page.getByRole("link", {name:/笔记原文/}).click();
  const waitOriginal = () => page.waitForFunction(value =>
    [...document.querySelectorAll("textarea")].some(input => input.value === value), n.body);
  await waitOriginal();

  await go("/");
  await press(process.platform === "darwin" ? "Meta+k" : "Control+k");
  await page.getByRole("combobox",{name:"搜索与命令"}).fill(n.body);
  await page.getByRole("option",{name:new RegExp(n.title)}).click();
  await waitOriginal();

  await go("/reports");
  await page.locator(`.review-events a[href="/notes?note=${n.id}"]`).click();
  await waitOriginal();
  console.log("排在 201 篇之后的笔记仍可从项目、全局搜索和复盘打开原文");
  assert.deepEqual(errors, []);
  console.log("Wiki 项目隔离、模板、草稿、保存、关联与解除、检索、手机布局、冲突保护通过");
} catch (e) {
  if (process.env.UI_DIR) await page.screenshot({ path: process.env.UI_DIR + "/wiki-error.png" });
  throw e;
} finally {
  await browser.close();
}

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
import { readFile } from "node:fs/promises";
const { unzipSync, strFromU8 } = createRequire(new URL("../../web/package.json", import.meta.url))("fflate");
async function download(label) {
  const button = page.getByRole("button", { name: label, exact: true });
  await button.focus();
  const [file] = await Promise.all([page.waitForEvent("download"), press("Enter")]);
  assert.ok(!/[\\/]/.test(file.suggestedFilename()));
  return readFile(await file.path());
}
try {
  await page.route("**/api/workbench/areas", (route) =>
    route.fulfill({ status: 404, json: { message: "Cannot GET /api/workbench/areas" } }),
  );
  await go("/areas");
  await page.getByText(/领域接口不可用/).waitFor();
  await page.unroute("**/api/workbench/areas");
  await click("重试");
  await wait(".areas");
  assert.equal(await page.locator("main [role=alert]").count(), 0);
  const p = await create("/projects", { name: "研究 / 测试", note: "测试项目说明" });
  await create("/tasks", { title: "写方案", projectId: p.id });
  const doc = { title: "../同名:资料", projectId: p.id, inbox: false };
  const first = await create("/notes", { ...doc, body: "## 测试\n\n[[链接]]\n", tags: "记录,决策" });
  const second = await create("/notes", { ...doc, body: "---\nauthor: me\n---\n原始内容" });
  await create("/notes", { title: "不应导出", body: "独立笔记" });
  await create("/notes", { ...doc, title: "领域不应导出", tags: "生活领域" });
  await go("/projects/" + p.id + "/wiki?note=" + first.id);
  await wait(".wiki-body");
  const md = String(await download("导出 Markdown"));
  assert.ok(md.includes("lifeos_id: " + first.id) && md.endsWith(first.body));
  await page.getByLabel("搜索项目文档").fill("链接");
  await page.waitForFunction(() => document.querySelectorAll(".wiki-options button").length === 1);
  const zip = unzipSync(await download("导出项目 ZIP"));
  const paths = Object.keys(zip);
  assert.equal(paths.length, 3);
  assert.ok(paths.every((n) => !n.includes("../") && !n.startsWith("/") && !n.includes("\\")));
  const content = (suffix) => strFromU8(zip[paths.find((n) => n.endsWith(suffix))]);
  assert.equal(content("-" + first.id + ".md"), md);
  assert.equal(content("-" + second.id + ".md"), second.body);
  assert.ok(content("项目概览.md").includes("写方案"));
  await go("/notes?note=" + second.id);
  await wait("#note-title");
  assert.equal(String(await download("导出 Markdown")), second.body);
  assert.deepEqual(errors, []);
  console.log("领域 404 恢复、单篇导出、中文同名文件、属性保留、项目隔离、完整 ZIP 和键盘下载通过");
} finally {
  await browser.close();
}

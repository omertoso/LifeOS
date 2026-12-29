import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { localDay } from "@lifeos/shared";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright");
const base = process.argv[2];
assert.match(base, /^http:\/\/localhost:\d+\/api$/);
const origin = new URL(base).origin;
assert.notEqual(new URL(base).port, "8100");
async function call(path, data, status) {
  const response = await fetch(
    base + path,
    data && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) },
  );
  const body = await response.json();
  assert(status ? response.status === status : response.ok, path + JSON.stringify(body).slice(0, 200));
  return body;
}
const today = localDay();
const p = await call("/projects", { name: "跨设备验证" });
const mk = (title) => call("/tasks", { title, projectId: p.id });
const a = await mk("调研"),
  b = await mk("验证");
const ids = [a.id, b.id];
const priority = await call("/tasks/batch", { ids, priority: "high" });
assert.equal((await call("/tasks/" + a.id)).priority, "high");
await call("/tasks/batch/" + priority.token + "/undo", {});
assert.equal((await call("/tasks/" + a.id)).priority, "normal");
await call("/tasks/batch/" + priority.token + "/undo", {}, 409);
const complete = await call("/tasks/batch", { ids, done: true });
await call("/tasks/bulk-update", { ids: [b.id], done: false });
await call("/tasks/batch/" + complete.token + "/undo", {}, 409);
assert((await call("/tasks/" + a.id)).doneAt);
console.log("批量撤销、重复使用、版本冲突和整组保护通过");
await call("/goals", { title: "验证学习目标", projectId: p.id });
const note = await call("/notes", { title: "现场笔记", body: "未变更的原文", inbox: false });
const skill = await call("/notes", { title: "需求分析", tags: "能力方向", inbox: false });
const next = await call("/notes", { title: "原型验证", tags: "能力方向", inbox: false });
await call("/notes", {
  title: "原型验证",
  tags: "工作台/能力,技能=" + next.id + ",前置=" + skill.id + ",当前等级=熟悉,期望等级=独立",
  inbox: false,
});
await call("/notes", { title: "口语练习", tags: "工作台/练习,复测日=" + today, inbox: false });
const path = "/planning/preferences";
await call(path, { version: "", values: { "private.text": "hidden" } }, 400);
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
try {
  const errors = [];
  async function open(width = 1440) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    page.setDefaultTimeout(5000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (r) =>
      r
        .request()
        .url()
        .startsWith(origin + "/")
        ? r.continue()
        : r.abort(),
    );
    return page;
  }
  const page = await open(),
    mobile = await open(390);
  const btn = (page, name) => page.getByRole("button", { name, exact: true }).first();
  for (const device of [page, mobile]) {
    await device.goto(origin + "/settings-history");
    await btn(device, "核对两端配置").waitFor();
    if (device === page)
      await device.evaluate(() =>
        localStorage.setItem(
          "lifeos.watch.v1",
          JSON.stringify({
            days: 7,
            decisions: false,
            stalled: false,
            blocked: false,
            deadlines: false,
            practice: true,
          }),
        ),
      );
    await btn(device, "核对两端配置").click();
    await btn(device, device === page ? "上传本机并同步" : "用服务端替换本机并同步").click();
    await btn(device, "停止同步").waitFor();
    assert.equal(
      await device.evaluate(() => JSON.parse(localStorage.getItem("lifeos.watch.v1")).practice),
      true,
    );
  }
  const packet = await call(path);
  assert((await call(path + "/alerts")).rows.some((row) => row.id === "practice" && row.count === 1));
  await call(path, { ...packet, version: "" }, 409);
  await page.goto(origin + "/automation");
  const pushed = page.waitForResponse(
    (r) => r.url() === base + path && r.request().method() === "POST" && r.ok(),
  );
  await page.getByLabel("练习需要复测").uncheck();
  await pushed;
  assert.equal((await call(path)).values["watch.v1"].practice, false);
  await mobile.evaluate(() => window.dispatchEvent(new Event("focus")));
  await mobile.waitForFunction(() => !JSON.parse(localStorage.getItem("lifeos.watch.v1")).practice);
  await call(path, { version: (await call(path)).version, values: { "portfolio.order": [123] } });
  await mobile.evaluate(() => {
    localStorage.setItem("lifeos.portfolio.order", "[456]");
    window.dispatchEvent(new Event("focus"));
  });
  await mobile.getByText("两端版本有变化", { exact: false }).waitFor();
  assert.deepEqual((await call(path)).values["portfolio.order"], [123]);
  assert.equal(await mobile.evaluate(() => localStorage.getItem("lifeos.portfolio.order")), "[456]");
  console.log("独立浏览器间同步、冲突双端保留、后台提醒检查通过");
  await btn(mobile, "停止同步").click();
  await page.goto(origin + "/settings-history");
  await btn(page, "停止同步").click();
  for (const device of [page, mobile])
    for (const url of ["strategy", "skills"]) {
      await device.goto(origin + "/" + url);
      await btn(device, "展开关系图").click();
      const region = device.locator(".relations");
      assert(
        await region
          .locator("path")
          .first()
          .evaluate((p) => p.getTotalLength() > 0 && getComputedStyle(p).stroke !== "none"),
      );
      await btn(device, "放大").click();
      await btn(device, "适应宽度").click();
      await device.waitForFunction(() => {
        const map = document.querySelector(".relations");
        return map && map.scrollWidth <= map.clientWidth + 1;
      });
      if (device === mobile)
        assert(
          await region
            .locator("a[data-depth=\"1\"]").first()
            .evaluate((e) => e.offsetTop > 80),
        );
      assert(await device.locator("main").evaluate((e) => e.scrollWidth <= e.clientWidth + 2));
      if (process.env.FINAL_DIR)
        await device.screenshot({
          path: process.env.FINAL_DIR + "/r79-" + device.viewportSize().width + "-" + url + ".png",
        });
      if (url === "skills") {
        await region.getByText("原型验证", { exact: true }).click();
        assert(await device.locator("#skill-" + next.id).evaluate((e) => e.open));
      }
    }
  console.log("两种宽度的战略图、能力依赖、缩放和定位通过");
  await page.goto(origin + "/notes?note=" + note.id);
  const field = page.locator('[data-work-note="' + note.id + '"]');
  await field.fill("草稿不能丢失");
  await field.evaluate((e) => e.setSelectionRange(2, 4));
  await btn(page, "工作现场").click();
  await btn(page, "固定当前页").click();
  await page.goto(origin + "/week");
  await page.locator(".work-tabs a").first().click();
  await field.waitFor();
  await page.waitForFunction(() => document.querySelector("[data-work-note]")?.selectionStart === 2);
  assert.equal(await field.inputValue(), "草稿不能丢失");
  assert.equal((await call("/notes")).find((n) => n.id === note.id).body, "未变更的原文");
  assert.deepEqual(errors, []);
  console.log("页签定位、未保存草稿与光标恢复通过");
} finally {
  await browser.close();
}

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
const project = await call("/projects", { name: "产品实践" });
const cycle = await call("/projects/" + project.id + "/cycles", {
  name: "验证",
  startDay: "2026-03-01",
  endDay: "2026-03-07",
});
const task = await call("/tasks", { title: "验证原型", projectId: project.id, dueDay: today, cycleId: cycle.id });
const goal = await call("/goals", { title: "完成用户验证", projectId: project.id });
const started = new Date().toISOString();
for (let i = 0; i < 2; i++)
  await call("/workbench/focus", {
    taskId: task.id,
    started,
    seconds: 3000,
    complete: false,
    notes: "记录一次",
    next: "复盘",
  });
const stats = await call("/planning/insights");
assert.equal(stats.sessions.length, 1);
assert.equal(stats.sessions[0].seconds, 3000);
assert.deepEqual(stats.sessions[0].projects, [project.id]);
assert(stats.tasks.some((t) => t.id === task.id));
const clone = "/planning/projects/" + project.id + "/clone";
await call(clone, { expectedCreatedAt: "2000-01-01T00:00:00.000Z", name: "过期来源" }, 409);
assert.equal((await call("/projects")).length, 1);
const copy = await call(clone, { name: "新实践", cycleStart: "2027-02-26" });
const data = await call("/projects/" + copy.id);
assert.equal(data.cycles[0].endDay, "2027-03-04");
assert.equal(data.tasks[0].cycleId, data.cycles[0].id);
assert.equal(data.tasks[0].dueDay, null);
assert.equal((await call("/projects/" + project.id)).cycles[0].startDay, "2026-03-01");
console.log("专注去重、模板来源冲突、迭代平移、原项目保留通过");
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
try {
  const page = await browser.newPage({
    viewport: { width: 1500, height: 960 },
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(5500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) =>
    route
      .request()
      .url()
      .startsWith(origin + "/")
      ? route.continue()
      : route.abort(),
  );
  const main = page.locator("main");
  const button = (name) => main.getByRole("button", { name: new RegExp(name + "$") });
  const go = async (path) => {
    await page.goto(origin + path);
    await main.locator("h1").first().waitFor();
    await main.locator(".flow").waitFor();
    await main.locator(".flow .loading").waitFor({ state: "hidden" });
  };
  await go("/week");
  await main.getByLabel("加入本周重点").selectOption(String(goal.id));
  await page.reload();
  await button("移出本周").waitFor();
  await main.locator("summary").filter({ hasText: "本周时间" }).click();
  await main.getByLabel("固定责任（小时）").fill("60");
  await main.getByLabel("睡眠与休息（小时）").fill("76");
  await button("保存到本机").click();
  await main.locator(".week-band").getByText("31 小时 30 分").waitFor();
  await go("/investment");
  await main.getByText("50 分钟", { exact: true }).first().waitFor();
  await go("/decisions");
  await main.getByText("记录决策", { exact: true }).click();
  const form = main.locator("form").first();
  await form.getByLabel("标题").fill("先验证需求");
  for (const item of await form.locator("textarea").all()) await item.fill("检验投放效果");
  await form.locator("input[type=date]").fill(today);
  await button("保存决策").click();
  await main.getByText("待验证", { exact: false }).first().waitFor();
  await go("/automation");
  await main.getByLabel("决策需要验证").check();
  await page.goto(origin);
  await main.getByText("决策需要验证", { exact: false }).waitFor();
  await go("/decisions");
  await main.getByText("补充验证").click();
  for (const item of await main.locator("form:visible textarea").all()) await item.fill("实际证据");
  await button("保存验证").click();
  await main.getByText("已验证", { exact: false }).first().waitFor();
  await go("/automation");
  await main.getByText(/当前命中 0/).waitFor();
  await go("/skills");
  await main.getByLabel("能力名称").fill("架构 / 项目交付");
  await button("新增能力").click();
  await main.getByText(/项目交付.*未开始/).waitFor();
  await go("/coach");
  await button("使用数据提纲").click();
  assert.match(await main.getByLabel("复盘草稿").inputValue(), /50 分钟/);
  await page.reload();
  await main.getByLabel("复盘草稿").waitFor();
  assert.match(await main.getByLabel("复盘草稿").inputValue(), /50 分钟/);
  await main.getByLabel("复盘草稿").clear();
  await page.addInitScript(() => {
    Object.defineProperty(window, "LanguageModel", {
      configurable: true,
      value: {
        availability: async () => "available",
        create: async () => ({
          prompt: async (facts) => (facts.includes("50 分钟") ? "本地模型模拟结果" : "输入错误"),
          destroy: () => {},
        }),
      },
    });
  });
  await go("/coach");
  await button("本机 AI 生成").click();
  await page.waitForFunction(() => document.querySelector("main textarea")?.value === "本地模型模拟结果");
  await main.getByLabel("复盘草稿").clear();
  await go("/energy");
  await main.getByText("记录精力", { exact: true }).click();
  await main.getByLabel("今日精力").selectOption("4");
  await main.getByLabel("影响因素").fill("午间散步");
  await button("保存精力").click();
  await main.getByText("精力 4 / 5").waitFor();
  await go("/resources");
  await main.getByText("记录资源", { exact: true }).click();
  await main.getByLabel("标题").fill("个人笔记");
  await main.getByLabel("地址或文件路径").fill("obsidian://open?vault=test&file=demo");
  await main.getByLabel("用途").fill("复习");
  await button("保存资源").click();
  assert.equal(await main.getByText("打开资源 ↗").getAttribute("href"), "obsidian://open?vault=test&file=demo");
  await go("/templates");
  await main.getByLabel("模板来源").selectOption(String(project.id));
  await button("保存模板").click();
  await button("使用模板").click();
  await main.getByLabel("新项目名称").fill("界面模板验收");
  await button("创建独立项目").click();
  await page.waitForURL("**/projects/*");
  await main.locator(".project-heading").waitFor();
  console.log("本周重点、学习方向、决策验证、自动提醒和复盘提纲通过");
  for (const width of [1500, 1100, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const name of [
      "week",
      "balance",
      "portfolio",
      "investment",
      "templates",
      "skills",
      "bottlenecks",
      "resources",
      "timeline",
      "decisions",
      "principles",
      "calibration",
      "energy",
      "automation",
      "coach",
    ]) {
      await go("/" + name);
      if (width === 390 && (await page.locator("html").getAttribute("data-theme")) === "dark")
        await page.locator(".topbar-theme").click();
      await page.waitForTimeout(80);
      const excess = await main.evaluate((el) => el.scrollWidth - el.clientWidth);
      if (excess > 3) errors.push(name + " " + width + " overflow " + excess);
      if (await main.locator("[role=alert]").count()) errors.push(name + " load failed");
      if (process.env.UI_DIR && ["week", "portfolio", "timeline"].includes(name) && [1500, 390].includes(width))
        await page.screenshot({ path: process.env.UI_DIR + "/" + width + "-" + name + ".png" });
    }
    console.log(width, "15 routes");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}

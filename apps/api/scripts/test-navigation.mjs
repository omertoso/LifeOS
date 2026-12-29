import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright");
const base = process.argv[2];
assert.match(base, /^http:\/\/localhost:\d+\/api$/);
assert.notEqual(new URL(base).port, "8100");
const origin = new URL(base).origin;
async function call(path, data) {
  const res = await fetch(
    base + path,
    data && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) },
  );
  assert(res.ok, path + " " + res.status);
  return res.json();
}
const project = await call("/projects", { name: "实验项目", status: "active" });
await call("/projects/" + project.id + "/milestones", { title: "首次试用" });
const task = await call("/tasks", { title: "练习任务" });
const goal = await call("/goals", {
  title: "发布成果",
  outcome: { baseline: "起步", standard: "提交", minutes: 90 },
});
const path = "/goals/" + goal.id + "/outcome";
const [plan] = await call(path);
await call(path, { kind: "work", text: "验收文档", version: plan.version });
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
try {
  const page = await browser.newPage({ reducedMotion: "reduce", serviceWorkers: "block" });
  page.setDefaultTimeout(5000);
  const errors = [];
  await page.setViewportSize({ width: 1440, height: 960 });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) =>
    route
      .request()
      .url()
      .startsWith(origin + "/")
      ? route.continue()
      : route.abort(),
  );
  const button = (name) => page.getByRole("button", { name, exact: true });
  const go = async (route) => {
    await page.goto(origin + route);
    await page.locator("main h1").first().waitFor();
  };
  await go("/vision");
  const body = page.getByLabel("愿景与方向", { exact: true });
  for (const text of ["三年方向", "新的方向"]) {
    await body.fill(text);
    await body.press("Control+s");
    await page
      .locator("main")
      .getByText(/ · #\d+/)
      .first()
      .waitFor();
    await page.waitForFunction(
      (n) => document.querySelectorAll("main a[href^='/notes?note=']").length === n,
      text === "三年方向" ? 1 : 2,
    );
  }
  await page.reload();
  await body.waitFor();
  assert.equal(await body.inputValue(), "新的方向");
  await button("收藏人生蓝图").click();
  const left = () => page.locator("main").evaluate((el) => el.getBoundingClientRect().left);
  const start = await left();
  await button("项目工作台").click();
  assert.equal(await left(), start);
  assert.equal(await button("人生规划").count(), 1);
  assert.equal(await button("人生规划").getAttribute("aria-expanded"), "false");
  await button("进入项目实验项目").click();
  await button("实验项目 · 更多").click();
  await page.getByLabel("项目图标").selectOption("开发");
  await page.getByLabel("标识颜色").selectOption("蓝色");
  await button("保存标识").click();
  await button("固定项目实验项目").click();
  await button("打开收藏实验项目").waitFor();
  await button("实验项目 · 看板").press("Enter");
  await page.locator(".project-tools .on").filter({ hasText: "看板" }).waitFor();
  await button("实验项目 · 里程碑").click();
  await page.locator("main").getByText("首次试用").click();
  await page.locator(".ms:focus").waitFor();
  await button("打开收藏人生蓝图").click();
  await body.waitFor();
  await page.getByRole("separator", { name: "侧栏宽度" }).press("ArrowRight");
  await page.waitForFunction(() => document.querySelector(".side")?.offsetWidth === 232);
  await button("折叠侧栏").click();
  await page.waitForFunction(() => document.querySelector(".side")?.offsetWidth === 56);
  await button("项目工作台").press("ArrowRight");
  await page.locator(".nav-flyout").waitFor();
  assert.equal(await left(), 56);
  await page.keyboard.press("Escape");
  await page.locator(".nav-flyout").waitFor({ state: "hidden" });
  await button("展开侧栏").click();
  await button("人生规划").press("ArrowLeft");
  assert.equal(await button("人生规划").getAttribute("aria-expanded"), "false");
  await button("人生规划").press("ArrowRight");

  assert(await button("战略地图").evaluate((button) => button === document.activeElement));
  await button("项目工作台").click();
  await button("全局排期").click();
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await button("从导航创建项目").click();
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await button("成果与思考").click();
  await button("成果库").click();
  await page.locator("main").getByText("验收文档", { exact: false }).waitFor();
  await page.getByLabel("搜索成果").fill("找不到的证据");
  await page.getByText("没有匹配的成果").waitFor();
  await page.getByLabel("搜索成果").clear();
  await button("学习与突破").click();
  await button("生词本").click();
  await page.locator("main h2").filter({ hasText: "生词本" }).first().waitFor();
  await button("学习实验").click();
  await page.getByLabel("选择实验任务").selectOption(String(task.id));
  await page.locator("main summary").filter({ hasText: "学习问题" }).first().click();
  await page.locator("main textarea").first().fill("如何完成这次练习？");
  await button("记录问题").click();
  await page.locator("main summary").filter({ hasText: "如何完成这次练习？" }).waitFor();
  await button("学习计划").click();
  await page.getByLabel("安排学习问题").waitFor();
  await page.getByLabel("安排学习问题").selectOption({ index: 1 });
  await page.getByLabel("选择学习目标").waitFor();
  console.log("蓝图版本、收藏、项目树、里程碑、成果、阅读通过");
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of [
      "/vision",
      "/results",
      "/annual",
      "/milestones",
      "/experiments",
      "/learning",
      "/preferences",
      "/integrations",
    ]) {
      await go(route);
      await page.waitForTimeout(150);
      const overflow = await page.locator("main").evaluate((el) => el.scrollWidth - el.clientWidth);
      assert(overflow <= 3, route + " overflow " + overflow + " at " + width);
    }
  }
  await button("打开导航").click();

  await button("项目工作台").click();
  await button("全局排期").waitFor();
  await button("人生规划").click();
  await button("人生蓝图").click();
  await body.waitFor();
  for (const width of [1326, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await go("/strategy");
    if (width === 390) await button("打开导航").click();
    await button("战略地图").waitFor();
    const before = await left();
    if (process.env.NAV_DIR)
      await page.screenshot({ path: process.env.NAV_DIR + "/sidebar-" + width + ".png" });
    await button("学习与突破").click();
    await button("学习计划").waitFor();
    assert.equal(await left(), before);
  }
  assert.deepEqual(errors, []);
  console.log("三种宽度、移动导航通过");
} finally {
  await browser.close();
}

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
const goal = await call("/goals", { title: "目标验证" });
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
try {
  const page = await browser.newPage({ reducedMotion: "reduce", serviceWorkers: "block" });
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (r) =>
    r
      .request()
      .url()
      .startsWith(origin + "/")
      ? r.continue()
      : r.abort(),
  );
  const main = page.locator("main");
  const btn = (name) => page.getByRole("button", { name, exact: false }).first();
  const go = async (path) => {
    await page.goto(origin + "/" + path);
    await main.locator("h1").first().waitFor();
    await main.locator(".studio,.studio-row,.studio-tree,.desk-tools").first().waitFor();
  };
  const fill = async (root, values) => {
    for (const [name, value] of Object.entries(values)) {
      const input = root.getByLabel(name).first();
      if (await input.evaluate((e) => e.tagName === "SELECT")) await input.selectOption({ label: value });
      else await input.fill(value);
    }
  };
  await go("opportunities");
  await fill(main, {
    名称: "改善反馈",
    方向: "目标验证",
    预期收益: "节约一周",
    投入小时: "6",
    放弃什么: "其他方案",
    复议日: today,
  });
  await btn("保存机会").click();
  await btn("转为项目").waitFor();
  const source = (await call("/planning/insights")).events.find((n) => n.kind === "机会");
  await btn("转为项目").click();
  await page.waitForURL(/projects\/\d+/);
  await call("/planning/opportunities/" + source.id + "/start", {}, 409);
  const projects = await call("/projects");
  assert.equal(projects.length, 1);
  assert((await call("/planning/goals")).some((r) => r.project === projects[0].id && r.goal === goal.id));
  const action = await call("/tasks", { title: "任务验证", projectId: projects[0].id, dueDay: today });
  const done = await call("/tasks/bulk-update", { ids: [action.id], done: true });
  assert(done.undoVersion);
  await call(
    "/tasks/bulk-update",
    { ids: [action.id], done: false, undoVersion: "2001-01-01T00:00:00.000Z" },
    409,
  );
  assert((await call("/tasks/" + action.id)).doneAt);
  await call("/tasks/bulk-update", { ids: [action.id], done: false, undoVersion: done.undoVersion });
  assert.equal((await call("/tasks/" + action.id)).doneAt, null);
  const learning = await call("/notes", { title: "验证学习路径", tags: "工作台/机会", inbox: false });
  const converted = await call("/planning/opportunities/" + learning.id + "/start?mode=learn", {});
  await page.goto(origin + "/learning?question=" + converted.questionId);
  await page.waitForFunction(
    (id) => document.querySelector('[aria-label="安排学习问题"]')?.value === String(id),
    converted.questionId,
  );
  assert((await call("/tasks/learning/skills")).questions.some((q) => q.id === converted.questionId));
  await go("strategy");
  await main
    .getByText(/改善反馈/)
    .first()
    .click();
  await main.getByText("任务验证").waitFor();
  await go("actions");
  await main.getByPlaceholder("视图名称").fill("今日关注");
  await btn("保存视图").click();
  await btn("今日关注").waitFor();
  await page.locator("body").press("Shift+Digit2");
  await btn("固定当前页").click();
  await page.locator(".work-tabs a").waitFor();
  await page.locator("body").press("Shift+Digit2");
  await page.getByPlaceholder("@ 搜索").fill("任务验证");
  await page
    .getByRole("dialog")
    .getByText(/任务验证/)
    .first()
    .waitFor();
  await page.getByText("任务操作", { exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "标记完成" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "重新打开" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "撤销", exact: true }).click();
  await page.waitForFunction(
    async (id) => !(await (await fetch("/api/tasks/" + id)).json()).doneAt,
    action.id,
  );

  await btn("工作现场").click();
  await btn("切换专注模式").click();
  await btn("退出专注").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "快速收集", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("支出", { exact: true }).click();
  await dialog.getByLabel("金额（元）").fill("12.34");
  await dialog.getByPlaceholder("支出分类").fill("餐饮");
  await dialog.getByRole("button", { name: /保存/ }).click();
  await dialog.waitFor({ state: "hidden" });
  assert((await call("/ledger")).some((e) => e.category === "餐饮" && e.cents === 1234));
  await go("settings-history");
  await btn("选择版本").click();
  await btn("确认恢复").click();
  await page.waitForFunction(() => !localStorage.getItem("lifeos.desk.views"));
  console.log("转项目、重复提交保护、目标关联、工作现场、配置恢复通过");
  for (const [route, kind, values, follow, data] of [
    [
      "lab",
      "试验",
      {
        基线: "15",
        目标值: "10",
        单位: "分钟",
        假设: "更快",
        只改变一件事: "计时",
        停止条件: "一周",
        验证日: today,
      },
      "评估",
      { 实测值: "12", 结论: "保留方法", 依据: "计时记录" },
    ],
    [
      "practice",
      "练习",
      { 通过标准: "独立完成", 应用场景: "设计", 复测日: today },
      "复测",
      { 表现: "独立完成", 证据: "成果", 间隔天数: "3" },
    ],
    ["limits", "底线", { 维度: "睡眠", 每日下限分钟: "420" }, "记录", { 实际分钟: "400" }],
    ["sop", "流程", { 步骤: "编写\n复核" }, "执行", {}],
    ["turns", "转折", { 发生日: today, 类型: "成就", 发生了什么: "完成", 改变了什么: "更好" }],
    ["showcase", "作品", { 实际成果: "上线", 量化变化: "提高" }],
  ]) {
    await go(route);
    await fill(main, { 名称: kind + "样本", ...values });
    await btn("保存" + kind).click();
    await main
      .getByText(kind + "样本", { exact: true })
      .first()
      .waitFor();
    if (follow) {
      const detail = main.locator("details").first();
      await detail.locator("summary").click();
      await fill(detail, data);
      if (follow === "执行") for (const c of await detail.getByRole("checkbox").all()) await c.check();
      await btn("保存" + follow).click();
      await main.getByText(/历史 · 1/).waitFor();
    }
    console.log(kind + "通过");
  }
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of [
      "strategy",
      "opportunities",
      "actions",
      "project-health",
      "settings-history",
      "lab",
      "practice",
      "sop",
      "showcase",
      "turns",
      "limits",
    ]) {
      await go(route);
      if (process.env.STUDIO_DIR && width !== 320 && ["actions", "strategy", "lab"].includes(route))
        await page.screenshot({ path: process.env.STUDIO_DIR + "/" + width + "-" + route + ".png" });
      assert(await main.evaluate((e) => e.scrollWidth <= e.clientWidth + 2), width + " " + route);
    }
    console.log(width + " · 11 routes");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}

import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_PATH || "playwright",
);
const base = process.argv[2];
assert.match(base, /^http:\/\/localhost:\d+\/api$/);
assert.notEqual(new URL(base).port, "8100");
const origin = new URL(base).origin;
async function call(path, data) {
  const res = await fetch(
    base + path,
    data && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    },
  );
  assert(res.ok, path + " " + res.status);
  return res.json();
}
const goal = await call("/goals", {
  title: "交付第一期独立播客",
  outcome: {
    baseline: "已有采访大纲",
    standard: "发布节目并收到三条听众反馈",
    minutes: 90,
  },
});
const project = await call("/projects", {
  name: "城市声音 · 第一期",
  status: "active",
});
for (const title of [
  "确定采访提纲",
  "录制嘉宾对谈",
  "整理时间轴与节目简介",
  "发布音频并收集反馈",
]) {
  await call("/tasks", {
    title,
    projectId: project.id,
    dueDay: new Date().toLocaleDateString("sv-SE"),
  });
}
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
try {
  const page = await browser.newPage({
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  page.setDefaultTimeout(6000);
  await page.route("**/*", (r) =>
    r
      .request()
      .url()
      .startsWith(origin + "/")
      ? r.continue()
      : r.abort(),
  );
  const open = page.getByRole("button", { name: "使用路径", exact: true });
  const current = page.locator('a[aria-current="step"]');
  const shot = async (name) => {
    if (process.env.GUIDE_DIR)
      await page.screenshot({
        path: process.env.GUIDE_DIR + "/" + name + ".png",
      });
  };
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(origin + "/");
    await page.getByText("确定采访提纲").first().waitFor();
    if (width === 1440) await shot("today");
    await open.click();
    await current.waitFor();
    assert.match(await current.innerText(), /今日/);
    assert(
      await page
        .locator("[role=dialog]")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    if (width === 1440) await shot("guide");
    if (width === 390) await shot("mobile");
    await page
      .getByLabel("选择使用路径")
      .selectOption({ label: "把任务排进日程" });
    await page.getByRole("link", { name: /日历/ }).press("Enter");
    await page.waitForURL("**/calendar");
    await open.click();
    await current.waitFor();
    assert.match(await current.innerText(), /日历/);
    assert.equal(await page.getByLabel("选择使用路径").inputValue(), "2");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  console.log("使用路径、跨页续接、键盘和三种宽度通过");
} finally {
  await browser.close();
}

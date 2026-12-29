import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright");
const base = process.argv[2];
assert.match(base, /^http:\/\/localhost:\d+\/api$/);
assert.notEqual(new URL(base).port, "8100");
const call = async (path, data) => {
  const r = await fetch(
    base + path,
    data && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) },
  );
  if (!r.ok) throw Error(await r.text());
  return r.json();
};
const project = await call("/projects", { name: "工作台验证" });
const route = "/projects/" + project.id;
const task = await call("/tasks", {
  title: "整理材料",
  projectId: project.id,
  dueDay: "2027-01-06",
  startMinute: 600,
  endMinute: 660,
});
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
const errors = [];
const page = await browser.newPage({ serviceWorkers: "block", reducedMotion: "reduce" });
page.on("pageerror", (err) => errors.push(String(err)));
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(msg.text().slice(0, 200));
});
page.on("response", (r) => {
  if (r.status() >= 400) errors.push(r.url());
});
page.setDefaultTimeout(5000);
const shot = async (name) => {
  if (process.env.UI_DIR) await page.screenshot({ path: process.env.UI_DIR + "/" + name + ".png" });
};
const go = async (path, selector) => {
  await page.goto(new URL(path, base).href);
  await page.locator(selector).first().waitFor();
};
const drag = async (from, to) => {
  const a = await page.locator(from).first().boundingBox(),
    b = await page.locator(to).first().boundingBox();
  await page.mouse.move(a.x + a.width * 0.45, a.y + a.height * 0.42);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width * 0.45 + 10, a.y + a.height * 0.42, { steps: 4 });
  await page.mouse.move(b.x + b.width * 0.5, b.y + Math.min(55, b.height * 0.45), { steps: 16 });
  await page.mouse.up();
};
try {
  const paths = [
    "/",
    "/inbox",
    "/tasks",
    "/calendar",
    "/projects",
    route,
    route + "/wiki",
    "/habits",
    "/ledger",
    "/health",
    "/monitors",
    "/diary",
    "/contacts",
    "/leads",
    "/notes",
    "/reading",
    "/areas",
    "/goals",
    "/reports",
    "/renewals",
    "/backup",
  ];
  for (const width of [1440, 390, 820]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ["dark", "light"]) {
      await go("/", ".today-tasks");
      if ((await page.locator("html").getAttribute("data-theme")) !== theme)
        await page.locator(".topbar-theme").click();
      for (const path of paths) {
        await go(
          path,
          path === route ? ".project-heading" : path === "/" || path === "/habits" ? ".today-tasks" : "main h1",
        );
        await page.waitForFunction(() => document.querySelector("main")?.innerText.length > 5);
        assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
        const overflow = await page.locator("main").evaluate((el) => el.scrollWidth - el.clientWidth);
        if (overflow > 3) errors.push(path + " " + width + " overflow " + overflow);
        if (["/", route, "/ledger"].includes(path) && width !== 820)
          await shot(width + theme + (path === route ? "project" : path === "/" ? "today" : "ledger"));
      }
      console.log(width, theme, paths.length, "routes");
    }
    if (width === 390) {
      await page.locator(".topbar-burger").click();
      await page.getByRole("button", {name:"关闭导航", exact:true}).click();
      await page.locator(".work-drawer").waitFor({ state: "hidden" });
      await page.locator(".topbar-burger").click();
      await page.getByRole("button", {name:"项目工作台",exact:true}).click();
      await page.locator(".side-drawer .nav-item").filter({ hasText: "项目" }).first().click();
      await page.locator(".work-drawer").waitFor({ state: "hidden" });
      await page.waitForURL("**/projects");
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await go(route, ".project-heading");
  await page.keyboard.press("n");
  await page.locator(".work-dialog input#title").waitFor();
  await page.locator(".work-accept").click();
  await page.locator(".field-error").waitFor();
  await shot("form");
  await page.keyboard.press("Escape");
  await page.locator(".work-dialog").waitFor({ state: "hidden" });
  await page.getByRole("tab", { name: "看板" }).click();
  await page.locator(".kb-card").waitFor();
  await shot("board");
  await drag(".kb-card", ".kb-col--doing");
  await page.locator(".kb-col--doing .kb-card").waitFor();
  assert.equal((await call(route)).tasks[0].stage, "doing");
  console.log("看板拖拽持久化通过");
  await go("/calendar?date=2027-01-06&view=week", ".cw-block");
  await shot("calendar");
  const patch = page.waitForResponse(
    (r) => r.url() === base + "/tasks/" + task.id && r.request().method() === "PATCH",
  );
  await drag(".cw-block", '.cw-hour[aria-label="2027-01-07 11:00 新建"]');
  assert((await patch).ok());
  const updated = (await call(route)).tasks[0];
  assert.equal(updated.dueDay, "2027-01-07");
  assert.notEqual(updated.startMinute, task.startMinute);
  console.log("周历跨日拖动与项目数据联动通过");
  await page.keyboard.press("Control+k");
  await page.locator(".work-dialog input:focus").fill("整理材料");
  await page.locator(".work-dialog button").filter({ hasText: "整理材料" }).first().waitFor();
  await shot("palette");
  assert.deepEqual(errors, []);
} catch (e) {
  console.error(page.url(), errors.slice(0, 8));
  await shot("error");
  throw e;
} finally {
  await browser.close();
}

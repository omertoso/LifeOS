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
import { localDay } from "@lifeos/shared";
const day = localDay();
const remove = async (path) => {
  const response = await fetch(base + path, { method: "DELETE" });
  assert.ok(response.ok, path + " " + response.status);
  const { undoToken } = await response.json();
  assert.ok(undoToken);
  return "/recycle/" + undoToken;
};
try {
  const p = await create("/projects", { name: "试验项目", nextAction: "原来写下的计划" });
  const task = await create("/tasks", {
    title: "推进材料",
    projectId: p.id,
    dueDay: day,
    startMinute: 540,
    endMinute: 600,
  });
  const other = await create("/tasks", { title: "跨项目待办", dueDay: day, startMinute: 555, endMinute: 610 });
  const goal = await create("/goals", {
    title: "完成材料",
    objective: "年度计划",
    projectId: p.id,
    deadline: Number(day.slice(0, 4)) + 1 + "-06-30",
    targetValue: 3,
  });
  const step = "/projects/" + p.id + "/next-task";
  assert.equal((await post(step, { taskId: other.id, expected: null })).status, 409);
  await go("/projects/" + p.id);
  await page.locator("summary").filter({ hasText: "项目概览" }).click();
  await Promise.all([
    page.waitForResponse((r) => r.url() === base + step && r.ok()),
    page.getByLabel("项目下一步任务").selectOption(String(task.id)),
  ]);
  assert.equal((await post(step, { taskId: null, expected: null })).status, 409);
  assert.equal((await read("/projects/" + p.id)).nextTaskId, task.id);
  await go("/goals");
  await wait(".goal-card");
  await click("Q1");
  assert.equal(await page.locator(".goal-card").count(), 0);
  await click("Q2");
  await click("设置自动推进");
  await page.getByRole("button", { name: /按实际数量替换进度/ }).click();
  await page.getByText("项目自动推进").waitFor();
  await go("/");
  await page.getByText("推进材料 · 预计 60 分钟").waitFor();
  await page
    .locator('a[href="/goals?focus=' + goal.id + '"]')
    .filter({ hasText: "完成材料" })
    .first()
    .waitFor();
  await click("专注下一步 推进材料");
  await page.locator(".desk-clock").waitFor();
  await press("Escape");
  await click("计划与收尾");
  await page.getByText(/1 项时间冲突/).waitFor();
  await click("重点 推进材料");
  await click("全选");
  await page.getByRole("button", { name: /改期 2 项/ }).click();
  await page.getByRole("button", { name: "撤销排期" }).waitFor();
  assert.notEqual((await read("/tasks/" + task.id)).dueDay, day);
  await click("撤销排期");
  await page.getByText(/1 项时间冲突/).waitFor();
  const after = await read("/tasks/" + task.id);
  assert.equal(after.dueDay, day);
  const stale = await post("/planning/move", {
    items: [
      { id: task.id, startDay: null, dueDay: "2027-11-01", version: after.updatedAt },
      { id: other.id, startDay: null, dueDay: day, version: "2000-01-01T00:00:00.000Z" },
    ],
  });
  assert.equal(stale.status, 409);
  assert.equal((await read("/tasks/" + task.id)).dueDay, day);
  await press("Escape");
  const check = page.locator('[data-task-check="' + task.id + '"]').first();
  await check.focus();
  await Promise.all([page.waitForResponse((r) => r.url() === base + "/planning/sync" && r.ok()), press("Space")]);
  assert.equal((await read("/goals"))[0].progressValue, 1);
  await page.getByText("选择下一步 →").waitFor();
  assert.equal((await post(step, { taskId: task.id, expected: task.id })).status, 409);
  await create(step, { taskId: null, expected: task.id });
  assert.equal((await read("/projects/" + p.id)).project.nextAction, "原来写下的计划");
  console.log("绑定、今日专注、完成后更换提示、原文本保留与过期写入保护通过");
  console.log("季度筛选、自动 KR、冲突、批量排期撤销与过期版本回滚通过");
  const taskRule = { id: goal.id, createdAt: goal.createdAt, source: "tasks", since: day, expected: 1 };
  assert.deepEqual(await create("/planning/sync", taskRule), { value: 1, changed: false });
  assert.equal((await read("/goals"))[0].progressHistory.length, 1);
  const evidence = await read("/planning/goals/" + goal.id + "/tasks?since=" + day);
  assert.deepEqual(evidence.map(t => t.id), [task.id]);
  await go("/goals");
  await page.getByText("计入明细").click();
  await page.locator('details a[href="/tasks?focusTask=' + task.id + '"]').waitFor();
  const parent = await create("/tasks", { title: "父项", projectId: p.id });
  const child = await create("/tasks", { title: "子项", parentId: parent.id });
  const note = await create("/notes", { title: "项目文档", projectId: p.id });
  const clone = await create("/planning/projects/" + p.id + "/clone", { name: "模板验证" });
  const copy = await read("/projects/" + clone.id);
  assert.ok(copy.tasks.every((t) => !t.doneAt && !t.dueDay));
  assert.equal(copy.tasks.find((t) => t.title === "子项").parentId, copy.tasks.find((t) => t.title === "父项").id);
  const undo = await remove("/projects/" + p.id);
  await create(undo, {});
  assert.equal((await read("/tasks/" + child.id)).projectId, p.id);
  assert.ok((await read("/workbench/wiki/" + p.id)).docs.some((n) => n.id === note.id));
  assert.equal((await post(undo, {})).status, 404);
  const restoreTask = await remove("/tasks/" + parent.id);
  await create(restoreTask, {});
  assert.equal((await read("/tasks/" + child.id)).parentId, parent.id);
  await remove("/notes/" + note.id);
  await go("/backup?recycle=1");
  await click("恢复");
  await page.getByText("暂无可恢复内容").waitFor();
  assert.ok((await read("/workbench/wiki/" + p.id)).docs.some((n) => n.id === note.id));
  console.log("项目模板、项目关联、父子任务、笔记回收、重复恢复保护通过");
  const q = await read("/reports?kind=quarterly&period=2024-Q1");
  assert.deepEqual(q.bounds, { start: "2024-01-01", end: "2024-03-31" });
  const yr = await read("/reports?kind=yearly&period=2024");
  assert.equal(yr.bounds.end, "2024-12-31");
  await go("/reports");
  await click("季");
  await click("对比上期");
  await page.getByText(/^上期 .*本期/).waitFor();
  await wait("main textarea");
  await page.locator("main textarea").fill("下个季度读三本书");
  await press("Control+s");
  await page.getByText(/查看复盘笔记/).waitFor();
  await click("转为行动");
  await page.getByLabel("行动项目").selectOption(String(p.id));
  await page.getByRole("button", { name: /创建待办/ }).click();
  await page.getByText("查看行动 →").waitFor();
  const first = (await read("/reports?kind=quarterly")).actions;
  assert.equal(first.length, 1);
  const links = await read("/links?type=task&id=" + first[0].id);
  assert(links.some((l) => l.type === "note"));
  await click("转为行动");
  await page.getByLabel("行动内容").fill("重复请求不能重写原标题");
  await click("创建待办");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.deepEqual((await read("/reports?kind=quarterly")).actions, first);
  const request = {
    kind: "weekly",
    periodKey: "2025-W10",
    decision: "邀请评审",
    title: "邀请评审",
    projectId: p.id,
  };
  const pair = await Promise.all([create("/reports/action", request), create("/reports/action", request)]);
  assert.equal(pair[0].id, pair[1].id);
  assert.equal(pair.filter((t) => t.created).length, 1);
  const actionId = pair[0].id;
  assert.ok((await fetch(base + "/tasks/" + actionId, {
    method:"PATCH",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({title:"已改标题",notes:"用户的独立备注"}),
  })).ok);
  assert.deepEqual(await create("/reports/action",request), { id:actionId, created:false });
  const actions = async () => (await read("/reports?kind=weekly&period=2025-W10")).actions;
  assert.deepEqual((await actions()).map(a=>a.id),[actionId]);
  assert.equal((await read("/tasks/"+actionId)).notes,"用户的独立备注");
  assert.equal((await read("/links?type=task&id="+actionId)).length,0);
  const undoAction = await remove("/tasks/"+actionId);
  assert.equal((await actions()).length,0);
  await create(undoAction,{});
  assert.deepEqual(await create("/reports/action",request), { id:actionId, created:false });
  await create("/reports/reflection", { ...request, content: "邀请评审" });
  assert((await read("/links?type=task&id=" + pair[0].id)).some((l) => l.type === "note"));
  await page.locator("main textarea").fill("验证资料\n下个季度读三本书");
  await click("转为行动");
  await page.getByLabel("复盘决定").selectOption("0");
  await click("标记暂缓");
  assert.equal(await page.locator("main textarea").inputValue(), "【暂缓】验证资料\n下个季度读三本书");
  await page.locator("main textarea").focus();
  await Promise.all([
    page.waitForResponse((r) => r.url() === base + "/reports/reflection" && r.ok()),
    press("Control+s"),
  ]);
  await create(step, { taskId: child.id, expected: null });
  await page.setViewportSize({width:375,height:812});
  await go("/reports");
  await click("季");
  const chooseAction = page.getByRole("button",{ name:"设为项目下一步 下个季度读三本书" });
  await chooseAction.focus();
  await press("Enter");
  await page.getByText(/将「子项」换成/).waitFor();
  await create(step, { taskId:parent.id, expected:child.id });
  await Promise.all([page.waitForResponse(r=>r.url()===base+step && r.status()===409), click("确认更换")]);
  assert.equal((await read("/projects/"+p.id)).nextTaskId,parent.id);
  await page.getByRole("button",{name:"确认更换"}).waitFor({state:"hidden"});
  await chooseAction.click();
  await page.getByText(/将「父项」换成/).waitFor();
  await click("确认更换");
  const todayStep = page.getByRole("link",{name:"今日 · 项目下一步 →"});
  await todayStep.waitFor();
  assert.equal((await read("/projects/"+p.id)).nextTaskId,first[0].id);
  assert.equal((await read("/tasks/"+parent.id)).doneAt,null);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await todayStep.focus();
  await press("Enter");
  await page.getByRole("button",{name:"专注下一步 下个季度读三本书"}).waitFor();
  console.log("复盘行动回到今日、并发冲突、原任务保留与手机键盘通过");
  await page.setViewportSize({width:1440,height:960});
  await go("/reports");
  await click("季");
  await page
    .getByRole("link", { name: /下个季度读三本书/ })
    .first()
    .waitFor();
  assert.equal(await page.locator("main textarea").inputValue(), "【暂缓】验证资料\n下个季度读三本书");
  console.log("复盘逐条暂缓、并发去重、来源关联、重进周期回查通过");
  await click("年");
  await wait("main textarea");
  assert.equal(await page.locator("main textarea").inputValue(), "");
  await page.setViewportSize({ width: 375, height: 812 });
  for (const url of ["/goals", "/", "/projects/" + p.id, "/reports", "/reading", "/backup"]) {
    await go(url);
    await wait("main h1");
    if (url === "/") await click("计划与收尾");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), url);
  }
  await create("/backup/restore", {
    mode: "merge",
    data: {
      readingPlans: [{ id: 99, label: "英语", enabled: false, url: "https://example.org/test" }],
      readingArticles: [
        {
          id: 1,
          planId: 99,
          day,
          title: "学习",
          source: "模拟",
          sourceKey: "mock-source",
          body: "offline",
          readAt: new Date().toISOString(),
        },
      ],
    },
  });
  const library = await read("/reading");
  const update = {
    id: goal.id,
    createdAt: goal.createdAt,
    source: "reading",
    planId: library.plans[0].id,
    since: day,
    expected: 1,
  };
  assert.equal((await create("/planning/sync", update)).value, 1);
  assert.equal((await post("/planning/sync", { ...update, expected: 0 })).status, 409);
  await page.setViewportSize({ width: 1440, height: 960 });
  await go("/reading");
  await page.getByText(/^学习计划 ·/).click();
  await page.getByLabel("选择学习目标").selectOption(String(goal.id));
  assert.equal(await page.getByLabel("进度来源").inputValue(), "reading:");
  await click("按实际数量替换进度");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await Promise.all([
    page.waitForResponse((r) => r.url() === base + "/planning/sync" && r.ok()),
    click("已读 · 撤销"),
  ]);
  assert.equal((await read("/goals"))[0].progressValue, 0);
  await click("自定义导航");
  const rss = page.getByRole("checkbox", { name: "RSS 订阅" });
  await rss.focus();
  await press("Space");
  await click("应用");
  await page.reload();
  await click("自定义导航");
  assert.equal(await rss.isChecked(), false);
  await click("恢复默认");
  await click("应用");
  assert.deepEqual(errors, []);
  console.log("季度年度归档、行动转化、移动端和 RSS 计数通过");
} catch (e) {
  console.error(page.url(), errors);
  if (process.env.UI_DIR) await page.screenshot({ path: process.env.UI_DIR + "/planning-error.png" });
  throw e;
} finally {
  await browser.close();
}

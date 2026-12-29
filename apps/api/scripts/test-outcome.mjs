import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { localDay } from "@lifeos/shared";
const base = process.argv[2];
assert.match(base, /^http:\/\/localhost:\d+\/api$/);
assert.notEqual(new URL(base).port, "8100");
async function api(path, data, status, method = data ? "POST" : "GET") {
  const r = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const out = await r.json();
  assert(status ? r.status === status : r.ok, path + " " + r.status + " " + JSON.stringify(out).slice(0, 140));
  return out;
}
const get = async () => api("/goals");
assert.equal((await get()).length, 0);
await api("/goals", { title: "无效日期", deadline: "2025-02-29" }, 400);
const legacy = await api("/goals", { title: "数量", deadline: "2028-02-29", targetValue: 2 });
await api("/goals/" + legacy.id, { deadline: "2028-04-31" }, 400, "PATCH");
assert.equal((await get())[0].deadline, "2028-02-29");
await Promise.all([1, 2].map(() => api("/goals/" + legacy.id + "/bump", { delta: 1 })));
const result = (await get())[0];
assert.equal(result.progressValue, 2);
assert.equal(result.stage, "done");
assert.equal(
  result.progressHistory.reduce((sum, r) => sum + r.delta, 0),
  2,
);
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright");
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
const page = await browser.newPage({ serviceWorkers: "block" });
page.setDefaultTimeout(6000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const go = (path) => page.goto(new URL(path, base).href);
const click = (name) => page.getByRole("button", { name }).first().click();
const dialog = page.getByRole("dialog");
try {
  await api("/goals", { title: "三月目标", deadline: "2028-03-01", targetValue: 3 });
  await go("/goals");
  for (const [label, expected] of [
    ["从近到远", ["数量", "三月目标"]],
    ["从远到近", ["三月目标", "数量"]],
  ]) {
    await page.getByLabel("排序方式").first().click();
    await page.getByRole("option", { name: new RegExp(label) }).click();
    await page.locator(".goal-card h3").nth(1).waitFor();
    assert.deepEqual(await page.locator(".goal-card h3").allTextContents(), expected);
  }

  const firstQuarter = await api("/goals", {objective:"提升英语",title:"一季度口语",deadline:"2028-03-31",targetValue:10});
  const archivedQuarter = await api("/goals", {objective:"提升英语",title:"一季度旧方法",deadline:"2028-03-01",targetValue:10});
  const secondQuarter = await api("/goals", {objective:"提升英语",title:"二季度阅读",deadline:"2028-06-30",targetValue:10});
  const progress = "/goals/" + firstQuarter.id;
  for (let i = 0; i < 12; i++) await api(progress + "/bump",{delta:1});
  await api("/goals/" + archivedQuarter.id,{progressValue:3,stage:"archived"},undefined,"PATCH");
  await api("/goals/" + secondQuarter.id,{progressValue:2},undefined,"PATCH");
  const renamePath = "/goals/objectives/rename";
  await api(renamePath,{from:"提升英语",to:"开口表达",period:"2028-Q1",expectedIds:[firstQuarter.id]},409);
  const records = await api(progress + "/progress?page=2&from=" + localDay() + "&to=" + localDay());
  assert.equal(records.net,12);
  assert.equal(records.total,12);
  assert.deepEqual(records.items.map(r=>r.valueAfter),[2,1]);
  assert.equal((await api(progress + "/progress?to=2000-01-01")).net,0);
  await go("/goals");
  const firstGroup = page.locator("section").filter({has:page.getByText("一季度口语",{exact:true})})
    .filter({has:page.getByText(/2028 Q1 · 2 项 KR/)}).last();
  await firstGroup.getByText(/平均进度 100%/).waitFor();
  await page.getByText(/2028 Q2 · 1 项 KR · 平均进度 20%/).waitFor();
  await firstGroup.getByText("查看计分项",{exact:true}).click();
  await firstGroup.getByText(/一季度口语 · 12 \/ 10 · 权重 1\/1/).waitFor();
  await firstGroup.getByText(/一季度旧方法 · 已搁置/).waitFor();
  await firstGroup.getByRole("button",{name:"重命名目标",exact:true}).click();
  await page.getByLabel("新的目标名称").fill("开口表达");
  await dialog.getByRole("button",{name:"重命名",exact:true}).click();
  await dialog.waitFor({state:"hidden"});
  const goalsById = new Map((await get()).map(item=>[item.id,item]));
  assert.equal(goalsById.get(firstQuarter.id).objective,"开口表达");
  assert.equal(goalsById.get(archivedQuarter.id).objective,"开口表达");
  assert.equal(goalsById.get(secondQuarter.id).objective,"提升英语");
  await page.locator("#goal-" + firstQuarter.id).getByText(/最近进度/).click();
  await page.getByRole("button",{name:"全部推进记录"}).click();
  await dialog.getByRole("button",{name:"下一页"}).click();
  await dialog.getByText(/\+1 → 1\s*$/).waitFor();
  await page.keyboard.press("Escape");
  console.log("同名跨季度、整组重命名、计分明细和完整进度分页通过");

  const decreasing = await api("/goals",{title:"降低例会耗时",baseline:10,targetValue:6,unit:"小时",precision:1});
  assert.equal(decreasing.progressValue,10);
  await api("/goals/" + decreasing.id + "/bump",{delta:-2});
  const metric = (await api("/overview/goals")).find(g=>g.id===decreasing.id);
  assert.equal(metric.percent,50);
  assert.equal(metric.current,8);
  await go("/goals");
  await page.locator("#goal-" + decreasing.id).getByText("50%",{exact:true}).waitFor();
  await page.locator("#goal-" + decreasing.id).getByRole("spinbutton",{name:"降低例会耗时 自定义增量"}).fill("-2");
  await page.locator("#goal-" + decreasing.id).getByRole("button",{name:"推进",exact:true}).click();
  await page.locator("#goal-" + decreasing.id).getByText("100%",{exact:true}).waitFor();
  assert.equal((await get()).find(g=>g.id===decreasing.id).progressValue,6);
  const fractional = await api("/goals",{title:"步行公里记录",targetValue:10,unit:"公里",precision:1});
  const fractionalPath = "/goals/" + fractional.id;
  await api(fractionalPath + "/bump",{delta:2.55},400);
  await api(fractionalPath + "/bump",{delta:2.5});
  await api(fractionalPath + "/bump",{delta:2.5});
  assert.equal((await get()).find(g=>g.id===fractional.id).progressValue,5);
  assert.deepEqual((await api(fractionalPath + "/progress")).items.map(entry=>entry.delta),[2.5,2.5]);
  console.log("下降指标 10→8→6、两笔 2.5 公里和精度边界通过");

  await api("/goals",{title:"无效第一步",kickoff:{step:" "}},400);
  assert.equal((await api("/projects")).length,0);
  await page.setViewportSize({width:375,height:812});
  await click("新建 OKR");
  await dialog.locator("#objective").fill("独立工作");
  await dialog.locator("#title").fill("独立完成英文选型");
  await dialog.getByRole("checkbox",{name:"凭证据确认达成"}).check();
  await page.getByLabel("当前情况").fill("依赖全文翻译");
  await page.getByLabel("成功标准").fill("现场回答评审问题");
  await page.getByLabel("每周可投入分钟").fill("180");
  await click("同时新建项目和第一步");
  const start = page.getByRole("button",{name:/创建并进入今日/});
  assert(await start.isDisabled());
  await page.getByLabel("新项目名称").fill("技术选型");
  await page.getByLabel("今天的第一步").fill("提交报告");
  await start.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button",{name:"专注下一步 提交报告"}).waitFor();
  await dialog.waitFor({ state: "hidden" });
  const g = (await get()).find((g) => g.requiresEvidence);
  assert(g);
  const goal = "/goals/" + g.id,
    path = goal + "/outcome";
  const [plan] = await api(path);
  assert.match(plan.body, /180 分钟/);
  await api(goal + "/bump", { delta: 1 }, 409);
  await api(goal, { stage: "done" }, 409, "PATCH");
  await api(
    "/planning/sync",
    { id: g.id, createdAt: g.createdAt, source: "reading", since: localDay(), expected: 0 },
    409,
  );
  await api("/notes/" + plan.id, { body: "改写标准" }, 409, "PATCH");
  await api("/notes/" + plan.id, undefined, 409, "DELETE");
  const projects = await api("/projects");
  assert.equal(projects.length,1);
  const [p] = projects;
  assert.equal(p.name,"技术选型");
  const detailAtStart = await api("/projects/"+p.id);
  assert.equal(detailAtStart.tasks.length,1);
  const [task] = detailAtStart.tasks;
  assert.equal(detailAtStart.nextTaskId,task.id);
  assert((await api("/workbench/wiki/"+p.id)).docs.some(n=>n.id===plan.id));
  await api("/goals",{title:"不能覆盖已有项目",projectId:p.id,kickoff:{step:"替换"}},409);
  assert.equal((await api("/projects/"+p.id)).nextTaskId,task.id);
  const invalid = {
    taskId: task.id,
    started: new Date().toISOString(),
    seconds: 10,
    notes: "不能计入数量目标",
    next: "",
    complete: true,
    evidence: { goal: legacy.id, kind: "work" },
  };
  await api("/workbench/focus", invalid, 409);
  await api("/workbench/focus", { ...invalid, notes: " ", evidence: { goal: g.id, kind: "feedback" } }, 409);
  assert.equal((await api("/tasks/" + task.id)).doneAt, null);
  await page.setViewportSize({ width: 375, height: 812 });
  await click("专注下一步 提交报告");
  await page.getByLabel("专注笔记").fill("提交初版选型报告");
  await page.getByLabel("专注成果目标").selectOption(String(g.id));
  await page.getByLabel("专注记录类型").selectOption("work");
  const [sent] = await Promise.all([
    page.waitForRequest((r) => r.url() === base + "/workbench/focus"),
    page.keyboard.press("Control+Enter"),
  ]);
  await dialog.waitFor({ state: "hidden" });
  const [work] = await api(path);
  assert.equal(work.kind, "work");
  assert.match(work.body, /提交初版选型报告/);
  assert.equal((await api("/workbench/focus", sent.postDataJSON())).id, work.id);
  assert.equal((await api(path)).length, 2);
  assert((await api("/tasks/" + task.id)).doneAt);
  await page.setViewportSize({ width: 1440, height: 960 });
  await go("/");
  await click("记录与核验");
  await page.getByLabel("记录类型").selectOption("obstacle");
  await page.getByLabel("成果内容").fill("遗漏例外条件");
  await click("保存记录");
  await dialog.waitFor({ state: "hidden" });
  const [block] = await api(path);
  await api(
    path,
    {
      kind: "confirm",
      version: block.version,
      proofId: block.id,
      proofVersion: block.updatedAt,
      text: "卡点不足以证明成果",
    },
    400,
  );
  assert.equal((await get()).find((t) => t.id === g.id).stage, "active");
  const resolve = {
    kind: "resolution",
    version: block.version,
    proofId: block.id,
    proofVersion: block.updatedAt,
    text: "过期或重复的办法",
  };
  await api(path, { ...resolve, proofId: work.id }, 400);
  await api(path, { ...resolve, proofVersion: "2020-01-01T00:00:00.000Z" }, 409);
  await page.setViewportSize({ width: 375, height: 812 });
  await go("/goals");
  await click("记录与核验");
  await page.getByLabel("记录类型").selectOption("resolution");
  await page.getByLabel("待处理卡点").selectOption(String(block.id));
  await page.getByLabel("成果内容").fill("将例外条件写进评审清单");
  await page.getByRole("button", { name: "保存记录" }).focus();
  await page.keyboard.press("Enter");
  await dialog.waitFor({ state: "hidden" });
  const solved = await api(path);
  assert.equal(solved[0].kind, "resolution");
  assert.equal(solved.find((r) => r.id === block.id).resolved, true);
  assert.match(solved[0].body, /遗漏例外条件/);
  assert.equal((await get()).find((t) => t.id === g.id).progressValue, 0);
  await api(path, { ...resolve, version: solved[0].version }, 409);
  await api(
    path,
    {
      ...resolve,
      kind: "confirm",
      version: solved[0].version,
      proofId: solved[0].id,
      proofVersion: solved[0].updatedAt,
    },
    400,
  );
  const extra = await api(path, { kind: "obstacle", text: "成本估算缺少依据", version: solved[0].version });
  await go("/reports");
  const section = page.locator('[data-result="' + g.id + '"]');
  await section.locator("summary").click();
  await section.getByRole("button", { name: /解决卡点 成本/ }).focus();
  await page.keyboard.press("Enter");
  const method = page.getByLabel("解决办法", { exact: true });
  await method.fill("对照两份报价");
  await page.keyboard.press("Escape");
  await page.reload();
  await section.locator("summary").click();
  await section.getByRole("button", { name: /继续草稿 成本/ }).click();
  await dialog.getByText("成本估算缺少依据", { exact: true }).waitFor();
  assert.equal(await method.inputValue(), "对照两份报价");
  await api("/notes/" + extra.noteId, { body: "成本估算需覆盖三家" }, undefined, "PATCH");
  await Promise.all([page.waitForResponse((r) => r.status() === 409), click("记录解决办法")]);
  await dialog.getByText("成本估算需覆盖三家", { exact: true }).waitFor();
  assert.equal(await method.inputValue(), "对照两份报价");
  await click("已核对最新记录");
  await method.fill("对照三份报价");
  await method.press("Control+s");
  await dialog.waitFor({ state: "hidden" });
  await section.getByText(/已解决 · 成本估算需覆盖三家/).waitFor();
  assert.equal((await api(path)).filter((r) => r.kind === "resolution").length, 2);
  assert.equal((await get()).find((t) => t.id === g.id).progressValue, 0);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await go("/goals");
  await click("记录与核验");
  await page.getByLabel("记录类型").selectOption("feedback");
  await page.getByLabel("存入项目资料").selectOption(String(p.id));
  await page.getByLabel("成果内容").fill("评审通过，三项限制均有依据");
  await click("保存记录");
  await dialog.waitFor({ state: "hidden" });
  const [proof] = await api(path);
  assert((await api("/workbench/wiki/" + p.id)).docs.some((n) => n.id === proof.id));
  await api(path, { kind: "feedback", version: block.version, text: "过期提交" }, 409);
  await api("/notes/" + proof.id, { body: "复核后通过" }, undefined, "PATCH");
  const confirm = {
    kind: "confirm",
    version: proof.version,
    proofId: proof.id,
    proofVersion: proof.updatedAt,
    text: "达标",
  };
  await api(path, confirm, 409);
  await page.setViewportSize({ width: 375, height: 812 });
  await click("记录与核验");
  await page.getByLabel("记录类型").selectOption("confirm");
  await page.getByLabel("确认依据").selectOption(String(proof.id));
  await dialog.getByText("复核后通过", { exact: true }).first().waitFor();
  await page.getByLabel("成果内容").fill("能解释选型依据");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await click("确认达成");
  await dialog.waitFor({ state: "hidden" });
  await api(path, confirm, 409);
  const final = (await get()).find((t) => t.id === g.id);
  assert.equal(final.stage, "done");
  assert.equal(final.progressHistory.length, 1);
  const [receipt] = await api(path);
  assert.match(receipt.body, /复核后通过/);
  assert.match(receipt.body, /现场回答评审问题/);
  const report = await api("/reports?kind=weekly");
  assert(report.activity.events.some((e) => e.route === "/notes?note=" + receipt.id));
  const other = await api("/projects", { name: "复用项目" });
  await api("/links", { sourceType: "project", sourceId: other.id, targetType: "goal", targetId: g.id });
  for (const kind of ["weekly", "monthly"]) {
    const { activity } = await api("/reports?kind=" + kind);
    const project = activity.projects.find((item) => item.id === p.id);
    assert.deepEqual(project.tasks, [{ id: task.id, title: task.title }]);
    assert.deepEqual(project.goals, [{ id: g.id, title: g.title, delta: 1 }]);
    assert.deepEqual(activity.projects.find((item) => item.id === other.id).goals, project.goals);
    assert.equal(activity.events.filter((e) => e.route === "/goals?focus=" + g.id).length, 1);
    assert(activity.events.some(e => e.route === "/goals?focus=" + firstQuarter.id &&
      e.measurement?.value === 11 && e.measurement?.currentTarget === 10));
  }
  await go("/reports");
  await page.getByText(/一季度口语 \+1 · 累计 11\/10（当前目标）/).waitFor();
  const comparison = page.locator('[data-result="' + g.id + '"]');
  await comparison.locator("summary").focus();
  await page.keyboard.press("Enter");
  await comparison.getByText(/现场回答评审问题/).waitFor();
  await comparison.getByText(/已解决 · 遗漏例外条件/).waitFor();
  await comparison.getByText(/解决办法 · 将例外条件写进评审清单/).waitFor();
  for (const r of [work, block, proof, receipt, solved[0]])
    await comparison.locator('a[href="/notes?note=' + r.id + '"]').waitFor();
  assert.equal((await api("/reports?kind=monthly&period=2020-01")).activity.results.length, 0);
  const detail = page.locator(".review-timeline details").filter({ hasText: "完成 1 项" }).first();
  await detail.locator("summary").click();
  for (const href of ["/projects/" + p.id, "/tasks?focusTask=" + task.id, "/goals?focus=" + g.id])
    await detail.locator('a[href="' + href + '"]').waitFor();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  const decision = { kind: "weekly", periodKey: report.periodKey, title: "预约研讨", decision: "讨论复盘" };
  const action = await api("/reports/action", decision);
  await api("/tasks/" + action.id, { notes: "仅保留会议地址" }, undefined, "PATCH");
  const snapshot = await api("/backup/export");
  await api("/backup/restore", { ...snapshot, mode: "replace" });
  assert.deepEqual((await api(path))[0], receipt);
  assert.equal((await api(path)).find((r) => r.id === block.id).resolved, true);
  assert.equal((await api("/backup/restore", { ...snapshot, mode: "merge" })).inserted, 0);
  assert.deepEqual(await api("/reports/action", decision), { id: action.id, created: false });
  assert.equal((await api("/tasks/" + action.id)).notes, "仅保留会议地址");
  // Move the plan and obstacle alone into a prior month in this isolated fixture.
  const data = structuredClone(snapshot.data);
  const old = "2024-02-12T12:00:00.000Z";
  for (const n of data.notes) if ([plan.id, block.id].includes(n.id)) n.createdAt = old;
  for (const l of data.entityLinks)
    if (
      l.sourceType === "goal" &&
      l.sourceId === g.id &&
      [plan.id, block.id].includes(l.targetId) && l.targetType === "note"
    )
      l.createdAt = old;
  await api("/backup/restore", { data, mode: "replace" });
  for (const month of ["2024-02", "2024-03"]) {
    const before = await api("/reports?kind=monthly&period=" + month);
    const historic = before.activity.results.find((r) => r.id === g.id).records;
    assert.equal(historic.length, 1);
    assert.equal(historic[0].resolved, false);
    assert.equal(historic[0].carried, month === "2024-03");
  }
  const latest = await api("/reports?kind=monthly");
  const carried = latest.activity.results.find((r) => r.id === g.id).records.find((r) => r.id === block.id);
  assert(carried.carried && carried.resolved);
  await go("/reports");
  await section.locator("summary").waitFor();
  await click("上一周期");
  await page.getByRole("button",{name:"下一周期",disabled:false}).waitFor();
  await section.locator("summary").click();
  await section.getByText(/往期未解 · 遗漏例外条件/).waitFor();
  assert.equal(await section.getByRole("button",{name:/解决卡点/}).count(),0);
  assert.deepEqual(errors, []);
  console.log("证据确认、跨项目资料与周复盘、并发、闰日、手机和备份往返通过");
} catch (e) {
  console.log(
    errors,
    await page
      .locator("body")
      .innerText()
      .then((t) => t.slice(-500)),
  );
  throw e;
} finally {
  await browser.close();
}

// 仅使用键盘驱动浏览器。API 只用于验证持久化结果。
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { localDay, dayDiff } from "@lifeos/shared";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright");
const base = process.argv[2];
assert.match(base ?? "", /^http:\/\/localhost:\d+\/api$/);
assert.notEqual(new URL(base).port, "8100");
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
const page = await browser.newPage();
page.setDefaultTimeout(5000);
const press = key => page.keyboard.press(key);
const input = text => page.keyboard.insertText(text);
const visible = selector => page.waitForSelector(selector);
const dialogClosed = () => page.waitForSelector('[role="dialog"]:visible', { state: "hidden" });
async function tabTo(selector, back = false) {
  await visible(selector);
  for (let i = 0; i < 48; i++) {
    if (await page.locator(selector + ":focus").count()) return;
    await press(back ? "Shift+Tab" : "Tab");
  }
  throw Error("键盘无法到达 " + selector);
}
async function activate(selector, back) {
  await tabTo(selector, back);
  await press("Enter");
}
async function confirm() {
  await activate('[role="dialog"]:visible .work-footer .work-accept:not(:disabled)');
  await dialogClosed();
}
async function menu(trigger, text, back = false) {
  await activate(trigger, back);
  await visible('[role="menu"]:visible [role="menuitem"]:focus');
  for (let i = 0; i < 10; i++) {
    const item = page.locator('[role="menuitem"]:focus');
    if ((await item.innerText()).trim() === text) {
      await press("Enter");
      await visible('[role="dialog"]:visible');
      return;
    }
    const previous = await item.getAttribute("data-menu-id");
    await press("ArrowDown");
    await page.waitForFunction(id => document.activeElement?.getAttribute("data-menu-id") !== id, previous);
  }
  throw Error("键盘菜单缺少 " + text);
}
async function detail() {
  const res = await fetch(base + new URL(page.url()).pathname);
  assert.ok(res.ok);
  return res.json();
}
async function post(path, data) {
  const res = await fetch(base + path, { method: "POST", headers: {"content-type":"application/json"}, body: JSON.stringify(data) });
  assert.ok(res.ok, path);
  return res.json();
}
try {
  await page.goto(new URL("/projects", base).href);
  await activate('button:has-text("新建项目")');
  await visible('input[placeholder="比如：LifeOS 迭代"]:focus');
  await input("键盘工作流");
  await press("Enter");
  await page.waitForURL(/\/projects\/\d+$/);
  await activate(".cycle-create");
  await visible('input[aria-label="迭代名称"]:focus');
  await input("第一轮交付");
  await press("Tab");
  await input("完成设计");
  await confirm();
  await visible(".cycle-focus");
  const { project, cycles } = await detail();
  assert.equal(project.name, "键盘工作流");
  assert.equal(cycles[0].name, "第一轮交付");
  assert.equal(cycles[0].goal, "完成设计");
  console.log("键盘新建项目和迭代通过");

  await press("n");
  await visible('input[placeholder="要做什么？"]:focus');
  await input("设计");
  await press("Enter");
  await visible("[data-task-check]:focus");
  await menu('[aria-label="任务操作 设计"]', "拆分任务");
  await tabTo('textarea[placeholder^="每行一个子任务"]');
  await input("调研\n调研");
  assert.equal(await page.getByText("标题重复", {exact:false}).count(), 2);
  assert(await page.getByRole("button", {name:"创建 2 个子任务"}).isDisabled());
  await page.locator('textarea[placeholder^="每行一个子任务"]').fill("调研\n原型");
  await confirm();
  const { tasks } = await detail();
  const parent = tasks.find(t => t.title === "设计");
  assert.equal(tasks.length, 3);
  assert(tasks.every(t => t.cycleId === cycles[0].id));
  assert.equal(tasks.filter(t => t.parentId === parent.id).length, 2);
  console.log("键盘创建、拆分与继承迭代通过");

  await activate('.trow-twist[aria-label="展开 2 个子任务"]', true);
  await menu('[aria-label="任务操作 调研"]', "排期与里程碑");
  await activate('input[aria-label="排期方式"]');
  await visible(".work-list:visible");
  await press("ArrowDown");
  await press("Enter");
  await confirm();
  const research = (await detail()).tasks.find(t => t.title === "调研");
  assert.equal(research.dueDay, localDay());
  await tabTo('[data-task-check="' + research.id + '"]', true);
  await press("Space");
  await visible('[data-task-check="' + research.id + '"][aria-checked="true"]');
  console.log("键盘排期并完成单个子任务通过");

  await menu('.cycle-row button:has-text("管理")', "结束迭代", true);
  await visible('[role="dialog"]:visible:focus-within');
  await confirm();
  const closed = await detail();
  const [previous, next] = closed.cycles;
  assert.ok(previous.closedAt);
  assert.equal(previous.snapshot.length, 3);
  assert.deepEqual(previous.snapshot.filter(t => t.doneAt).map(t => t.id), [research.id]);
  assert.equal(closed.tasks.filter(t => t.cycleId === next.id && !t.doneAt).length, 2);
  assert.equal(closed.tasks.find(t => t.id === research.id).cycleId, null);
  console.log("键盘结转、复盘快照和已完成任务归属通过");
  await page.goto(new URL("/tasks?focusTask=" + research.id,base).href);
  await page.getByRole("dialog",{name:"编辑任务"}).getByText("迭代历史",{exact:true}).click();
  await page.getByRole("link",{name:"打开迭代快照"}).click();
  const taskHistory = page.getByRole("dialog",{name:"迭代复盘"});
  await taskHistory.locator("details[open] > summary").filter({hasText:previous.name}).waitFor();
  await press("Escape");
  for (const width of [375, 820, 1280]) {
    await page.setViewportSize({width,height:812});
    await page.reload();
    const bar = ".project-tools .seg-switch";
    await tabTo(bar+" [role=tab][aria-selected=true]");
    const xy = ()=>page.locator(bar).evaluate(el=>[el.offsetLeft,el.offsetTop,el.offsetWidth,el.offsetHeight]);
    const position = await xy();
    for(const key of ["Home","ArrowRight","End","Home"]) {
      await press(key);
      await visible(bar+' [role=tab][aria-selected=true]:focus');
      assert.deepEqual(await xy(),position);
      assert(await page.locator(bar).evaluate(el=>el.getBoundingClientRect().right<=innerWidth+1));
    }
  }
  console.log("375、820、1280 三视图切换位置通过");

  const projectPath = "/projects/" + project.id;
  const predecessor = await post("/tasks", {projectId:project.id, title:"依赖前置", dueDay:"2027-01-03",startMinute:900,endMinute:960});
  const successor = await post("/tasks", {projectId:project.id, title:"依赖后置", dueDay:"2027-01-03",startMinute:600,endMinute:660});
  const undated = await post("/tasks", {projectId:project.id,title:"未排期样例"});
  const distant = await post("/tasks", {projectId:project.id,title:"跨季度末尾",dueDay:"2027-04-04"});
  const timeline = projectPath + "/timeline";
  await post(timeline + "/links", {taskId:successor.id,predecessors:[predecessor.id],successors:[]});
  await post(projectPath + "/milestones", {title:"同日第一",dueDay:"2027-01-03"});
  await post(projectPath + "/milestones", {title:"同日第二",dueDay:"2027-01-03"});
  await page.goto(new URL(projectPath + "?view=timeline", base).href);
  await page.getByRole("button", {name:/^全部任务/}).first().click();
  const line = title => page.locator(".tl-body .tl-line").filter({has:page.getByRole("button",{name:"关联 "+title,exact:true})});
  const taskDate = id => fetch(base + "/tasks/" + id).then(r => r.json());
  const inputDate = page.getByLabel("时间线起点");
  await inputDate.fill("2027-01-01");
  assert.equal(await page.getByRole("button",{name:"关联 依赖后置"}).getAttribute("data-bad"), "true");
  await page.getByRole("button",{name:"查看 依赖后置 的前置任务"}).click();
  await page.getByRole("menuitem",{name:"依赖前置"}).click();
  await page.getByRole("dialog", {name:"编辑任务"}).waitFor();
  assert.equal(await page.getByPlaceholder("要做什么？").inputValue(), "依赖前置");
  await press("Escape");
  await page.getByRole("button",{name:"2027-01-03 里程碑 2"}).click();
  await page.getByRole("menuitem",{name:"同日第二"}).click();
  await page.locator(".work-dialog input:visible").first().waitFor();
  await press("Escape");
  const box = await line("依赖后置").locator(".tl-bar").boundingBox();
  assert(box);
  await line("依赖后置").getByRole("checkbox",{name:"选择 依赖后置"}).click();
  await line("未排期样例").getByRole("checkbox",{name:"选择 未排期样例"}).click();
  const drag = async () => {
    const current = await line("依赖后置").locator(".tl-bar").boundingBox();
    assert(current);
    await page.mouse.move(current.x + current.width / 2, current.y + current.height / 2);
    await page.mouse.down();
    await page.mouse.move(current.x + current.width / 2 + 36 * 3, current.y + current.height / 2, {steps: 5});
    await page.mouse.up();
    await page.getByRole("dialog",{name:"核对排期 · 1 项"}).waitFor();
  };
  await drag();
  await page.getByText(/跳过未排期项.*未排期样例/).waitFor();
  await page.getByRole("button",{name:"取消",exact:true}).click();
  assert.equal((await taskDate(successor.id)).dueDay,"2027-01-03");
  await drag();
  await page.getByRole("button",{name:"确认排期"}).click();
  await page.getByRole("button",{name:"撤销上次排期"}).waitFor();
  assert.equal((await taskDate(successor.id)).dueDay,"2027-01-06");
  assert.equal((await taskDate(undated.id)).dueDay,null);
  await page.getByRole("button",{name:"撤销上次排期"}).click();
  await page.getByRole("button",{name:"撤销上次排期"}).waitFor({state:"hidden"});
  assert.equal((await taskDate(successor.id)).dueDay,"2027-01-03");
  assert.equal((await taskDate(successor.id)).startDay,null);
  await line("依赖前置").locator(".tl-track").click({position:{x:200,y:15}});
  await page.getByRole("dialog",{name:"核对排期 · 1 项"}).waitFor();
  await press("Escape");
  assert.equal((await taskDate(predecessor.id)).dueDay,"2027-01-03");
  await page.getByRole("button",{name:"按周总览"}).click();
  assert(dayDiff(await inputDate.inputValue(), distant.dueDay) < 98);
  const inViewport = loc => loc.evaluate(el => {
    const box = el.getBoundingClientRect();
    return box.x >= 0 && box.right <= innerWidth;
  });
  assert(await inViewport(line("依赖前置").locator(".tl-bar")));
  assert(await inViewport(line("跨季度末尾").locator(".tl-bar")));
  console.log("同日分钟冲突、前置跳转、同日里程碑、改期核对、无日期跳过、撤销及跨季度总览通过");

  await page.getByRole("navigation", {name:"迭代范围"}).getByRole("button", {name:new RegExp(next.name)}).first().click();
  await page.getByRole("button", {name:/^筛选/}).click();
  await page.getByPlaceholder("视图名称").fill("迭代内筛选");
  await page.getByRole("button", {name:"保存当前筛选"}).click();
  await page.getByRole("navigation", {name:"迭代范围"}).getByRole("button", {name:/待办池/}).click();
  await page.getByPlaceholder("已保存视图").click();
  await page.getByRole("option", {name:"迭代内筛选"}).click();
  assert.equal(await page.getByRole("navigation", {name:"迭代范围"}).getByRole("button", {name:new RegExp(next.name)}).first().getAttribute("aria-pressed"), "true");
  await page.getByRole("button",{name:"迁移视图"}).click();
  const exporting = page.waitForEvent("download");
  await page.getByRole("button",{name:"导出视图设置"}).click();
  const exported = await exporting;
  const cleanContext = await browser.newContext({viewport:{width:1280,height:820}});
  try {
    const independent = await cleanContext.newPage();
    await independent.goto(new URL(projectPath, base).href);
    await independent.getByRole("button",{name:/^筛选/}).click();
    await independent.getByRole("button",{name:"迁移视图"}).click();
    await independent.getByLabel("导入文件").setInputFiles(await exported.path());
    await independent.getByText("将添加 1 个新视图。",{exact:true}).waitFor();
    await independent.getByRole("button",{name:"导入设置"}).click();
    await independent.getByPlaceholder("已保存视图").click();
    await independent.getByRole("option",{name:"迭代内筛选"}).click();
    assert.equal(await independent.getByRole("navigation",{name:"迭代范围"}).getByRole("button",{name:new RegExp(next.name)}).first().getAttribute("aria-pressed"),"true");
  } finally { await cleanContext.close(); }
  await press("Escape");

  const second = await post("/projects", {name:"独立视图测试"});
  const child = await post("/tasks", {title:"二层",parentId:successor.id});
  const deep = await post("/tasks", {title:"三层",parentId:child.id});
  await page.getByRole("navigation", {name:"迭代范围"}).getByRole("button", {name:/^全部任务/}).first().click();
  await page.locator(".project-tools").getByRole("tab",{name:"看板"}).click();
  await page.reload();
  const deepCard = page.locator(".kb-card").filter({has:page.getByRole("button",{name:"三层",exact:true})});
  await deepCard.waitFor();
  assert.match(await deepCard.innerText(), /依赖后置 \/ 二层/);
  const nextStage = deepCard.getByRole("button",{name:"移到下一列"});
  await nextStage.focus();
  await press("Enter");
  await page.locator(".kb-col--doing").getByRole("button",{name:"三层",exact:true}).waitFor();
  assert.equal((await taskDate(deep.id)).stage,"doing");

  await page.locator(".project-tools").getByRole("tab",{name:"列表"}).click();
  await page.getByPlaceholder("搜索任务").fill("依赖后置");
  await page.getByRole("button", {name:"依赖后置",exact:true}).click();
  await page.getByRole("dialog").locator("#parentId").click();
  await page.getByRole("option", {name:"依赖前置",exact:true}).waitFor();
  for (const excluded of ["依赖后置","二层","三层"]) assert.equal(await page.getByRole("option",{name:excluded,exact:true}).count(),0);
  await press("Escape");
  await press("Escape");
  await page.getByPlaceholder("搜索任务").fill("");
  const treeParent = page.locator(".trow").filter({has:page.getByRole("button",{name:"依赖后置",exact:true})});
  await treeParent.getByRole("button",{name:/^展开/}).click();
  const treeChild = page.locator(".trow").filter({has:page.getByRole("button",{name:"二层",exact:true})});
  await treeChild.getByRole("button",{name:/^展开/}).click();
  await page.getByRole("button",{name:"多选",exact:true}).click();
  await page.getByRole("checkbox",{name:"选择任务：三层",exact:true}).check();
  await treeParent.getByRole("button",{name:/^收起/}).click();
  await page.getByText("1 项当前隐藏",{exact:true}).waitFor();
  await page.locator(".project-content").getByRole("button",{name:"更多 ▾",exact:true}).click();
  await page.getByRole("menuitem",{name:"批量完成"}).click();
  await page.getByRole("dialog").getByText("三层",{exact:true}).waitFor();
  await press("Escape");
  assert.equal((await taskDate(deep.id)).doneAt,null);
  await page.getByRole("button",{name:"排期与里程碑",exact:true}).click();
  await page.getByLabel("设置里程碑").click();
  await page.getByRole("option",{name:"同日第一",exact:true}).click();
  await page.getByText(/还有 2 个未选任务/).waitFor();
  await page.getByRole("dialog").getByText(/依赖后置 · 待办池 · 无里程碑/).waitFor();
  await press("Escape");
  assert.equal((await taskDate(deep.id)).milestoneId,null);
  await page.locator(".project-tools").getByRole("tab",{name:"看板"}).click();
  await page.goto(new URL("/projects/" + second.id, base).href);
  await page.locator(".project-tools").getByRole("tab",{name:"时间线"}).click();
  await page.goto(new URL(projectPath, base).href);
  assert.equal(await page.locator(".project-tools").getByRole("tab",{name:"看板"}).getAttribute("aria-selected"), "true");
  await page.goto(new URL("/projects/" + second.id, base).href);
  assert.equal(await page.locator(".project-tools").getByRole("tab",{name:"时间线"}).getAttribute("aria-selected"), "true");
  console.log("已保存视图还原迭代范围，两个项目各自保留布局");

  await post(timeline, {changes:[{id:distant.id,dates:{startDay:"2027-01-30",dueDay:"2027-02-08"}}]});
  await page.goto(new URL("/calendar?view=week&date=2027-02-01&taskDisplay=range", base).href);
  await page.getByRole("button", {name:/跨季度末尾/}).first().waitFor();
  assert.equal(await page.getByRole("button", {name:/跨季度末尾/}).count(), 7);
  assert.match(await page.locator(".cal-legend").innerText(), /1 待办/);
  await page.getByRole("tab", {name:"仅截止日"}).click();
  await page.getByRole("button", {name:/跨季度末尾/}).first().waitFor({state:"hidden"});
  console.log("跨月周历显示执行区间，切回截止日隐藏中间日期，汇总去重");

  const phone = await browser.newContext({viewport:{width:375,height:820}, hasTouch:true, isMobile:true});
  try {
    const mobile = await phone.newPage();
    const cdp = await phone.newCDPSession(mobile);
    const writes = [];
    mobile.on("request", r => {
      if (r.method() === "POST" && r.url().endsWith(timeline)) writes.push(r.url());
    });
    await mobile.goto(new URL(projectPath + "?view=timeline", base).href);
    await mobile.getByLabel("时间线起点").fill("2027-01-01");
    const touchTrack = mobile.locator(".tl-track").first();
    await touchTrack.scrollIntoViewIfNeeded();
    const bounds = await touchTrack.boundingBox();
    assert(bounds && bounds.y >= 0);
    const touch = (type, x) => cdp.send("Input.dispatchTouchEvent", {
      type, touchPoints:type === "touchEnd" ? [] : [{x,y:bounds.y + 20}],
    });
    for (let count = 0; count < 10; count++) {
      await touch("touchStart", 345);
      for (const x of [330, 300, 265, 230, 195]) await touch("touchMove", x);
      await touch("touchEnd", 195);
    }
    assert(await mobile.locator(".tl-scroll").evaluate(el => el.scrollLeft) > 0);
    assert.deepEqual(writes, []);
    assert.equal((await taskDate(successor.id)).dueDay,"2027-01-03");
    await mobile.locator(".tl-scroll").evaluate(el => { el.scrollLeft = 0; });
    const mobileRow = mobile.locator(".tl-line").filter({has:mobile.getByRole("button",{name:"关联 依赖后置"})});
    await mobileRow.locator(".tl-date").tap();
    const dateEditor = mobile.getByRole("dialog", {name:"依赖后置"});
    await dateEditor.getByLabel("截止日期").fill("2027-01-04");
    await dateEditor.getByRole("button",{name:"保存",exact:true}).tap();
    await dateEditor.waitFor({state:"hidden"});
    assert.equal((await taskDate(successor.id)).dueDay,"2027-01-04");
    await mobile.getByRole("button",{name:"2027-01-03 里程碑 2"}).tap();
    await mobile.getByRole("menuitem",{name:"同日第二"}).tap();
    const milestoneInput = mobile.getByRole("dialog").locator("input:visible").first();
    assert.equal(await milestoneInput.inputValue(), "同日第二");
    await milestoneInput.fill("同日第二已编辑");
    await mobile.getByRole("dialog").getByRole("button",{name:"保存",exact:true}).tap();
    await mobile.getByRole("dialog").waitFor({state:"hidden"});
    const updatedProject = await fetch(base + projectPath).then(r => r.json());
    assert(updatedProject.milestones.some(item => item.title === "同日第二已编辑"));
  } finally { await phone.close(); }
  console.log("375 像素触屏横滑十次无排期写入，同日第二个里程碑可编辑");

  await page.goto(new URL(projectPath, base).href);
  await page.getByRole("navigation",{name:"迭代范围"}).getByRole("button",{name:new RegExp(next.name)}).first().click();
  await page.getByRole("button",{name:"从待办池排期"}).click();
  await page.getByRole("dialog").getByRole("checkbox",{name:"跨季度末尾",exact:true}).check();
  await page.getByRole("dialog").getByRole("button",{name:"确认",exact:true}).click();
  const review = page.getByRole("dialog",{name:"核对迭代与截止日"});
  await review.getByText(/跨季度末尾 · 截止 2027-02-08 · 超出 \d+ 天/).waitFor();
  await review.getByRole("button",{name:"保留截止日并分配"}).click();
  await review.waitFor({state:"hidden"});
  const assigned = await taskDate(distant.id);
  assert.equal(assigned.cycleId,next.id);
  assert.equal(assigned.dueDay,"2027-02-08");
  console.log("候选上级不受筛选影响、隐藏选中确认、里程碑范围和迭代越界确认通过");

  const inboxA = await post("/tasks",{title:"待归属甲",dueDay:"2027-02-10",notes:"已有收集备注"});
  const inboxB = await post("/tasks",{title:"待归属乙",notes:"另一条原文"});
  const inboxChild = await post("/tasks",{title:"待归属子项",parentId:inboxA.id});
  const urgent = await post("/projects",{name:"最紧急的里程碑"});
  await post("/projects/"+urgent.id+"/milestones",{title:"风险测试",dueDay:"2020-01-20"});
  const old = await post("/projects",{name:"最久未推进"});
  const saved = await fetch(base + "/backup/export").then(response => response.json());
  saved.data.projects.find(p => p.id === old.id).createdAt = "2020-01-01T00:00:00.000Z";
  await post("/backup/restore",{mode:"replace",data:saved.data});
  await page.goto(new URL("/projects", base).href);
  const risk = page.getByLabel("项目介入顺序");
  await risk.selectOption("blocked");
  await page.locator(".project-card").first().getByRole("heading",{name:"键盘工作流"}).waitFor();
  await page.locator(".project-card").first().getByText("1 项受阻",{exact:true}).waitFor();
  await risk.selectOption("milestone");
  await page.locator(".project-card").first().getByRole("heading",{name:"最紧急的里程碑"}).waitFor();
  await risk.selectOption("idle");
  await page.locator(".project-card").first().getByRole("heading",{name:"最久未推进"}).waitFor();
  await page.getByRole("button",{name:/^未归项目 · 2/}).click();
  const triage = page.getByRole("dialog",{name:"未归项目的任务"});
  await triage.getByLabel("分配到项目").click();
  await page.getByRole("option",{name:"独立视图测试",exact:true}).click();
  await triage.getByRole("checkbox",{name:/待归属甲/}).check();
  await triage.getByRole("checkbox",{name:"待归属乙",exact:true}).check();
  await triage.getByRole("button",{name:"核对分配"}).click();
  await triage.getByText(/将分配 3 项任务/).waitFor();
  await triage.getByRole("button",{name:"确认分配"}).click();
  await triage.waitFor({state:"hidden"});
  assert.equal((await taskDate(inboxA.id)).notes,"已有收集备注");
  assert.equal((await taskDate(inboxA.id)).dueDay,"2027-02-10");
  assert.equal((await taskDate(inboxB.id)).projectId,second.id);
  assert.equal((await taskDate(inboxChild.id)).projectId,second.id);
  console.log("项目介入排序、清单未归属计数、成组分配和原字段保留通过");
} catch (error) {
  console.error(await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 400)));
  console.error((await page.locator("body").innerText()).slice(-450));
  throw error;
} finally {
  await browser.close();
}

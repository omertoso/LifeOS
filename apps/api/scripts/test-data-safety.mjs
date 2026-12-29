import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { rename, unlink, readFile, stat, writeFile, readdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { localDay } from "@lifeos/shared";
const base = process.argv[2];
assert.match(base, /^http:\/\/localhost:\d+\/api$/);
assert(!base.includes(":8100/"));
const call = (path, data, method = "POST") =>
  fetch(
    base + path,
    data && { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) },
  );
async function api(...args) {
  const res = await call(...args);
  const json = await res.json();
  assert(res.ok, args[0] + " " + JSON.stringify(json.message));
  return json;
}
const dump = async () => (await api("/backup/export")).data;
assert(Object.values(await dump()).every((rs) => !rs.length));
const emptyDir = await mkdtemp(join(tmpdir(), "lifeos-empty-"));
try {
  const prior = join(emptyDir, "lifeos-backup-2024-01-01T10-30-00.json");
  await writeFile(prior, "test-history");
  await api("/backup/setting", { dir: emptyDir, keepCount: 1, enabled: false });
  assert.equal((await api("/backup/run", {})).ok, false);
  assert.equal(await readFile(prior, "utf8"), "test-history");
} finally {
  await rm(emptyDir, { recursive: true, force: true });
}
const { id: projectId } = await api("/projects", { name: "原本" });
const ms = await api("/projects/" + projectId + "/milestones", { title: "交付" });
const parent = await api("/tasks", { title: "父项", projectId, milestoneId: ms.id });
const child = await api("/tasks", { title: "子项", parentId: parent.id });
await api("/notes", { title: "文档", body: "原文", projectId });
const old = await dump();
const backup = structuredClone(old);
backup.projects[0].name = "另一库";
backup.notes[0].body = "另一份原文";
backup.tasks.reverse();
backup.taskDependencies.push({ beforeId: parent.id, afterId: child.id });
const merge = { mode: "merge", data: backup };
const preview = await api("/backup/preview", merge);
assert.equal(preview.remapped, 6);
assert.equal(preview.inserted, 7);
assert.deepEqual(await dump(), old);
assert.equal((await call("/backup/restore", merge)).status, 409);
await api("/tasks", { title: "预览后新增" });
const beforeMerge = await dump();
assert.equal((await call("/backup/restore", { ...merge, token: preview.token })).status, 409);
assert.deepEqual(await dump(), beforeMerge);
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright");
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
const page = await browser.newPage({ serviceWorkers: "block" });
page.setDefaultTimeout(6000);
try {
  await page.goto(new URL("/backup", base).href);
  const upload = () =>
    page
      .locator("input[type=file]")
      .first()
      .setInputFiles({
        name: "merge.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify({ data: backup })),
      });
  await upload();
  await page.getByText(/同编号内容不同/).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.deepEqual(await dump(), beforeMerge);
  await upload();
  await Promise.all([
    page.waitForResponse((r) => r.url() === base + "/backup/restore" && r.ok()),
    page.getByRole("button", { name: "确认合并" }).click(),
  ]);
  const merged = await dump();
  const other = merged.projects.find((p) => p.name === "另一库");
  assert.notEqual(other.id, projectId);
  const imported = merged.tasks.filter((t) => t.projectId === other.id);
  assert.equal(imported.length, 2);
  const a = imported.find((t) => !t.parentId),
    b = imported.find((t) => t.parentId);
  assert.equal(b.parentId, a.id);
  assert.equal(merged.milestones.find((m) => m.id === b.milestoneId).projectId, other.id);
  assert.deepEqual(merged.taskDependencies, [{ beforeId: a.id, afterId: b.id }]);
  const link = merged.entityLinks.find((l) => l.id !== old.entityLinks[0].id);
  const dest = (type) => (link.sourceType === type ? link.sourceId : link.targetId);
  assert.equal(dest("project"), other.id);
  assert.equal(dest("note"), merged.notes.find((n) => n.body === "另一份原文").id);
  assert.equal((await api("/backup/restore", merge)).inserted, 0);
  assert.deepEqual(await dump(), merged);
  console.log("同号项目预览、取消、陈旧确认拦截、父子层级与依赖重映射、重复导入通过");
  const verified = await api("/backup/export");
  assert.match(verified.checksum, /^[0-9a-f]{64}$/);
  const damaged = structuredClone(verified);
  damaged.data.projects[0].name = "文件中途被改动";
  assert.equal((await call("/backup/preview", { mode: "replace", ...damaged })).status, 400);
  assert.equal((await call("/backup/restore", { mode: "replace", ...damaged })).status, 400);
  assert.deepEqual(await dump(), merged);
  const missing = structuredClone(old);
  delete missing.contacts;
  const late = structuredClone(old);
  late.readingWords = [
    { id: 15, word: "x", context: "a", note: "", nextReview: "2027-01-01" },
    { id: 16, word: "x", context: "b", note: "", nextReview: "2027-01-01" },
  ];
  const nested = structuredClone(old);
  nested.projects[0].tasks = { deleteMany: {} };
  for (const data of [missing, late, nested]) {
    assert(!(await call("/backup/restore", { mode: "replace", data })).ok);
    assert.deepEqual(await dump(), merged);
  }
  const restored = await api("/backup/restore", { mode: "replace", data: old });
  assert.deepEqual(await dump(), old);
  assert.match(restored.safetyFile, /lifeos-test-\d+\/before-restore\//);
  assert.equal((await stat(restored.safetyFile)).mode & 0o777, 0o600);
  const safety = JSON.parse(await readFile(restored.safetyFile, "utf8"));
  assert.deepEqual(safety.data, merged);
  const folder = dirname(restored.safetyFile);
  await rename(folder, folder + ".hold");
  try {
    await writeFile(folder, "blocked", { flag: "wx" });
    const failed = await call("/backup/restore", { mode: "replace", ...safety });
    assert.equal(failed.status, 400);
    assert.match((await failed.json()).message, /安全副本写入失败/);
    assert.deepEqual(await dump(), old);
  } finally {
    await unlink(folder);
    await rename(folder + ".hold", folder);
  }
  await api("/backup/restore", { mode: "replace", ...safety });
  assert.deepEqual(await dump(), merged);
  console.log("缺表、嵌套写入、末表冲突回滚、替换前副本权限与完整恢复通过");
  const trip = await api("/calendar-events", { title: "跨月出行", startDay: "2027-01-27", endDay: "2027-01-29" });
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(new URL("/calendar?date=2027-01-28", base).href);
  async function drag(from, to, kind) {
    const source = page.locator(`[data-day="${from}"] .cal-chip.is-${kind}`);
    const cell = page.locator(`[data-day="${to}"]`);
    await source.waitFor();
    assert.equal(await source.getAttribute("draggable"), "true");
    const aBox = await source.boundingBox(),
      bBox = await cell.boundingBox();
    await page.mouse.move(aBox.x + 10, aBox.y + 10);
    await page.mouse.down();
    await page.mouse.move(bBox.x + 35, bBox.y + 40, { steps: 20 });
    await page.mouse.up();
  }
  const movedEvent = page.waitForResponse((r) => r.url() === base + "/calendar-events/" + trip.id);
  await drag("2027-01-28", "2027-02-01", "event");
  const answer = await movedEvent;
  assert.equal(answer.status(), 200, await answer.text());
  const event = (await dump()).calendarEvents[0];
  assert.equal(event.startDay, "2027-01-31");
  assert.equal(event.endDay, "2027-02-02");
  assert.equal(
    (
      await call(
        "/calendar-events/" + trip.id,
        { moveRange: true, startDay: "2027-01-15", expectedUpdatedAt: trip.updatedAt },
        "PATCH",
      )
    ).status,
    409,
  );
  const today = new Date();
  const future = localDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1));
  const target = localDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 3));
  const upcoming = await api("/tasks", { title: "还未逾期", dueDay: future });
  const range = await dump();
  Object.assign(
    range.tasks.find((t) => t.id === child.id),
    { startDay: "2020-02-28", dueDay: "2020-03-01" },
  );
  await api("/backup/restore", { mode: "replace", data: range });
  await page.goto(new URL("/calendar?date=2020-03-01", base).href);
  await drag("2020-03-01", "2020-02-27", "task");
  const dialog = page.getByRole("dialog");
  await dialog.getByText(/新截止日早于开始日/).waitFor();
  assert.equal(await dialog.getByText("只改截止日").count(), 0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await api("/tasks/" + child.id)).dueDay, "2020-03-01");
  await drag("2020-03-01", "2020-03-03", "task");
  await dialog.getByText("只改截止日").waitFor();
  await Promise.all([
    page.waitForResponse((r) => r.url() === base + "/tasks/" + child.id && r.ok()),
    dialog.getByText("平移整段").click(),
  ]);
  assert.equal((await api("/tasks/" + child.id)).startDay, "2020-03-01");
  await page.getByText("批量顺延到今天").click();
  await dialog.getByText(/子项/).waitFor();
  await api("/tasks/" + child.id, { title: "替换后的子项" }, "PATCH");
  const [rejected] = await Promise.all([
    page.waitForResponse((r) => r.url() === base + "/tasks/postpone-overdue"),
    dialog.getByText("确认顺延").click(),
  ]);
  assert.equal(rejected.status(), 409);
  assert.equal((await api("/tasks/" + child.id)).dueDay, "2020-03-03");
  const moved = await api("/tasks/" + child.id, { moveRange: true, dueDay: "2020-01-01" }, "PATCH");
  assert.equal(moved.startDay, "2019-12-30");
  assert.equal((await api("/tasks/postpone-overdue", { toDay: target })).moved, 1);
  assert.equal((await api("/tasks/" + upcoming.id)).dueDay, future);
  const task = await api("/tasks/" + child.id);
  assert.equal(Date.parse(task.dueDay) - Date.parse(task.startDay), 2 * 86400000);
  console.log("从事件中间日期跨月拖动、旧版本保护、任务跨年平移、只顺延已逾期项通过");

  const hierarchy = await api("/projects", { name: "交付进度回归" });
  const root = await api("/tasks", {title:"分组任务",projectId:hierarchy.id});
  const middle = await api("/tasks", {title:"二级分组",parentId:root.id});
  const leaf = await api("/tasks", {title:"实际交付",parentId:middle.id});
  assert.equal((await call("/tasks/bulk-update",{ids:[root.id,middle.id],done:true,stage:"doing"})).status,409);
  assert.equal((await api("/tasks/"+root.id)).stage,"todo");
  await api("/tasks/bulk-update",{ids:[root.id,middle.id,leaf.id],done:true});
  assert.equal((await api("/projects/"+hierarchy.id)).project.taskTotal,1);
  assert.equal((await api("/projects/"+hierarchy.id)).project.progress,100);
  const reopened=await api("/tasks/bulk-update",{ids:[leaf.id],done:false});
  assert.equal(reopened.reopened,2);
  assert.equal((await api("/tasks/"+root.id)).doneAt,null);
  await api("/tasks/bulk-update",{ids:[root.id,middle.id,leaf.id],done:true});
  const beforeKeep = (await api("/tasks/"+root.id)).doneAt;
  assert((await api("/tasks/"+leaf.id+"/reopen-impact")).some(task => task.id===root.id));
  assert.equal((await call("/tasks/bulk-update",{ids:[leaf.id],done:false,keepCompletedParentIds:[root.id]})).status,409);
  await page.goto(new URL("/projects/"+hierarchy.id,base).href);
  await page.getByRole("tab",{name:"看板",exact:true}).click();
  await page.locator(".kb-card").filter({has:page.getByRole("button",{name:leaf.title,exact:true})})
    .getByRole("button",{name:"移到上一列"}).click();
  const reopenDialog = page.getByRole("dialog",{name:"重新打开子任务？"});
  await reopenDialog.getByRole("checkbox",{name:/保留父任务已完成/}).check();
  await reopenDialog.getByRole("button",{name:"重新打开",exact:true}).click();
  await reopenDialog.waitFor({state:"hidden"});
  await page.locator(".kb-col--doing").getByRole("button",{name:leaf.title,exact:true}).waitFor();
  assert.equal((await api("/tasks/"+root.id)).doneAt,beforeKeep);
  assert.equal((await api("/tasks/"+root.id)).completedWithOpenChildren,true);
  assert.equal((await api("/projects/"+hierarchy.id)).tasks.find(task=>task.id===middle.id).completedWithOpenChildren,true);
  await api("/tasks/bulk-update",{ids:[leaf.id],done:true});
  assert.equal((await api("/tasks/"+root.id)).completedWithOpenChildren,false);
  await api("/tasks/"+middle.id+"/split",{titles:["追加交付"]});
  assert.equal((await api("/tasks/"+middle.id)).doneAt,null);
  assert.equal((await api("/tasks/"+root.id)).doneAt,null);
  assert.equal((await api("/projects/"+hierarchy.id)).project.progress,50);

  const fixture=await dump();
  const original=fixture.tasks.find(t=>t.id===leaf.id);
  const oldestId=10000;
  for(let i=0;i<1001;i++)fixture.tasks.push({...original,id:oldestId+i,
    title:i===0?"列表之外的任务":"分页任务 "+i,tag:"分页验证",priority:i===0?"low":"high",
    parentId:null,projectId:null,milestoneId:null,doneAt:null,createdAt:"2020-01-01T00:00:00.000Z"});
  await api("/backup/restore",{data:fixture,mode:"replace"});
  const first=await api("/tasks?page=1&tag="+encodeURIComponent("分页验证"));
  assert.equal(first.total,1001);
  assert.equal(first.items.length,100);
  assert(first.items.every(task=>task.priority==="high"));
  const last=await api("/tasks?page=11&tag="+encodeURIComponent("分页验证"));
  assert.deepEqual(last.items.map(task=>task.id),[oldestId]);
  await page.goto(new URL("/tasks?focusTask="+oldestId,base).href);
  const oldTaskTitle=page.getByRole("dialog",{name:"编辑任务"}).getByPlaceholder("要做什么？");
  await oldTaskTitle.waitFor();
  assert.equal(await oldTaskTitle.inputValue(),"列表之外的任务");
  await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"下一页",exact:true}).focus();
  await page.keyboard.press("Enter");
  await page.getByText(/第 2 \/ /).waitFor();

  // Fail only the auxiliary request, leaving the real temporary instance available.
  let monitoringFailed=true;
  let ledgerFailed=true;
  await page.route("**/api/overview/monitors",route=>monitoringFailed
    ? route.fulfill({status:500,json:{message:"模拟监控失败"}})
    : route.fulfill({json:{activeCount:1,alerts:[{id:1,name:"模拟监控恢复",value:1,targetValue:2}]}}));
  await page.route("**/api/overview/ledger",route=>ledgerFailed
    ? route.fulfill({status:500,json:{message:"模拟收支失败"}})
    : route.continue());
  await page.goto(new URL("/",base).href);
  const failedMonitor=page.getByRole("alert").filter({hasText:"监控信号读取失败"});
  await failedMonitor.waitFor();
  const failedLedger=page.getByRole("alert").filter({hasText:"收支读取失败"});
  await failedLedger.waitFor();
  await page.getByText("今日待办",{exact:false}).first().waitFor();
  monitoringFailed=false;
  await failedMonitor.getByRole("button",{name:"重试"}).click();
  await page.getByText("模拟监控恢复",{exact:true}).waitFor();
  await failedLedger.waitFor();
  ledgerFailed=false;
  await failedLedger.getByRole("button",{name:"重试"}).click();
  await failedLedger.waitFor({state:"hidden"});
  console.log("末级任务进度、层级完成保护、千条分页及深链接、监控故障独立重试通过");

  const habits = [];
  for (let i = 0; i < 24; i++) habits.push(await api("/habits", {name:"长列表习惯 " + i}));
  await page.reload();
  await page.getByText("24 项待打卡",{exact:true}).waitFor();
  const locateHabit = page.getByRole("button",{name:"定位末项"});
  await locateHabit.focus();
  await page.keyboard.press("Enter");
  const bottomHabit = page.locator(".tile-scroll .tile").last();
  assert.equal(await bottomHabit.evaluate(el => el === document.activeElement), true);
  assert(await page.locator(".tile-scroll").evaluate(el => el.scrollTop > 0));
  await page.keyboard.press("Enter");
  await page.getByText("23 项待打卡",{exact:true}).waitFor();

  const removalProject = await api("/projects", {name:"准备归档的项目"});
  const projectPath = "/projects/" + removalProject.id;
  const taskA = await api("/tasks", {title:"保留甲",projectId:removalProject.id});
  const taskB = await api("/tasks", {title:"保留乙",projectId:removalProject.id});
  const note = await api("/notes", {title:"保留原始资料",projectId:removalProject.id});
  await api(projectPath + "/timeline/links", {taskId:taskB.id,predecessors:[taskA.id],successors:[]});
  const previous = await api(projectPath + "/removal-impact");
  await api(projectPath + "/milestones", {title:"保留里程碑"});
  const removeUrl = version => projectPath + "?expectedImpact=" + encodeURIComponent(version);
  assert.equal((await call(removeUrl(previous.version), {}, "DELETE")).status,409);
  await page.goto(new URL("/projects",base).href);
  const card = page.getByRole("link",{name:"打开项目 准备归档的项目"});
  await card.getByRole("button",{name:"归档或删除"}).click();
  const archiveResponse = page.waitForResponse(r=>r.request().method()==="PATCH" && r.url().endsWith(projectPath));
  await page.getByRole("button",{name:"归档项目",exact:true}).click();
  assert((await archiveResponse).ok());
  await page.getByRole("dialog",{name:/归档「准备归档的项目」/}).waitFor({state:"hidden"});
  await card.waitFor({state:"hidden"});
  assert.equal((await api(projectPath)).project.status,"archived");
  await page.getByRole("tab",{name:"已归档",exact:true}).click();
  await card.getByRole("button",{name:"删除归档项目"}).click();
  await page.getByText(/1 个里程碑/).waitFor();
  await page.getByText(/1 条笔记关联/).waitFor();
  await page.getByText(/保留 1 条任务依赖/).waitFor();
  const deleteResponse = page.waitForResponse(r => r.request().method() === "DELETE" && r.url().includes(projectPath));
  await page.getByRole("button",{name:"确认删除"}).click();
  const deleted = await deleteResponse;
  assert(deleted.ok());
  const {undoToken} = await deleted.json();
  assert.equal((await api("/tasks/"+taskB.id)).projectId,null);
  assert((await dump()).taskDependencies.some(edge => edge.beforeId === taskA.id && edge.afterId === taskB.id));
  await api("/backup/preview",{mode:"replace",data:await dump()});
  assert((await api("/notes?include="+note.id)).some(row => row.id === note.id));
  await api("/recycle/"+undoToken,{});
  assert.equal((await api("/tasks/"+taskB.id)).projectId,removalProject.id);
  assert.equal((await api(projectPath + "/removal-impact")).notes,1);
  console.log("24 项习惯键盘定位、打卡计数、项目归档、删除影响与关联恢复通过");

  const pause = await api("/projects",{name:"暂停验收项目"});
  const ordinary = await api("/tasks",{title:"普通项目任务",projectId:pause.id,dueDay:localDay()});
  const hard = await api("/tasks",{title:"硬截止项目任务",projectId:pause.id,dueDay:localDay()});
  await page.goto(new URL("/projects/"+pause.id,base).href);
  await page.getByRole("button",{name:"项目详情",exact:true}).click();
  await page.getByLabel("项目状态").click();
  await page.getByRole("option",{name:"暂停",exact:true}).click();
  const pauseDialog = page.getByRole("dialog",{name:"暂停项目",exact:true});
  await pauseDialog.getByRole("checkbox",{name:/硬截止项目任务/}).check();
  await pauseDialog.getByRole("button",{name:"确认暂停"}).click();
  await pauseDialog.waitFor({state:"hidden"});
  const due = await api("/tasks?view=today");
  assert(due.some(task=>task.id===hard.id));
  assert(!due.some(task=>task.id===ordinary.id));
  const core = await api("/overview/today?view=core");
  assert(core.tasks.topOpen.some(task=>task.id===hard.id));
  assert(!core.tasks.topOpen.some(task=>task.id===ordinary.id));

  const removeTree = await api("/projects",{name:"移除中间层"});
  const removePath = "/projects/"+removeTree.id;
  const grouping = await api(removePath+"/milestones",{title:"迁移里程碑"});
  const upper = await api("/tasks",{title:"保留上层",projectId:removeTree.id,milestoneId:grouping.id});
  const bridge = await api("/tasks",{title:"删除中间任务",parentId:upper.id});
  const bottom = await api("/tasks",{title:"保留末层",parentId:bridge.id});
  await page.goto(new URL(removePath,base).href);
  await page.locator(".trow").filter({has:page.getByRole("button",{name:upper.title,exact:true})})
    .getByRole("button",{name:/^展开/}).click();
  await page.getByRole("button",{name:"任务操作 "+bridge.title}).click();
  await page.getByRole("menuitem",{name:"删除任务",exact:true}).click();
  const removeDialog = page.getByRole("dialog",{name:/删除「删除中间任务」/});
  await removeDialog.getByText(bottom.title,{exact:true}).waitFor();
  assert.equal(await removeDialog.getByLabel("子任务去向").inputValue(),String(upper.id));
  const deletion = page.waitForResponse(r=>r.request().method()==="DELETE"&&r.url().includes("/api/tasks/"+bridge.id));
  await removeDialog.getByRole("button",{name:"删除",exact:true}).click();
  const removed = await deletion;
  assert(removed.ok());
  const retained = await api("/tasks/"+bottom.id);
  assert.equal(retained.parentId,upper.id);
  assert.equal(retained.projectId,removeTree.id);
  assert.equal(retained.milestoneId,grouping.id);
  await api("/recycle/"+(await removed.json()).undoToken,{});
  assert.equal((await api("/tasks/"+bottom.id)).parentId,bridge.id);
  console.log("今日辅助故障独立恢复、暂停保留硬截止日、删除中间层上移及恢复通过");

  const feedTitle = "Apple 订阅测试，会议;开始\n续行" + "界".repeat(60);
  const sharedTask = await api("/tasks",{title:feedTitle,dueDay:localDay(),startMinute:600,endMinute:660});
  const legacyBackup = await dump();
  const originalItem = legacyBackup.tasks.find(task=>task.id===sharedTask.id);
  const legacyId = 99990;
  legacyBackup.tasks.push({...originalItem,id:legacyId,title:"无效旧日期",dueDay:localDay().slice(0,7) + "-4a"});
  await api("/backup/restore",{mode:"merge",data:legacyBackup});
  const fetchFeed = async () => {
    const response = await fetch(base + "/calendar-events/subscription.ics");
    assert(response.ok);
    assert.match(response.headers.get("content-type"),/^text\/calendar/);
    const content = await response.text();
    assert(!content.includes(`UID:lifeos-task-${legacyId}-`));
    assert(content.split("\r\n").every(line => Buffer.byteLength(line) <= 75));
    const item = content.replace(/\r\n /g,"").split("BEGIN:VEVENT").filter(row => row.includes(`UID:lifeos-task-${sharedTask.id}-`));
    assert.equal(item.length,1);
    return item[0];
  };
  const feedBefore = await fetchFeed();
  assert(feedBefore.includes("T100000"));
  assert(feedBefore.includes("会议\\;开始\\n续行"));
  const uid = row => row.split("\r\n").find(line => line.startsWith("UID:"));
  await api("/tasks/"+sharedTask.id,{startMinute:660,endMinute:720},"PATCH");
  const feedAfter = await fetchFeed();
  assert.equal(uid(feedBefore),uid(feedAfter));
  assert(feedAfter.includes("T110000"));
  await page.goto(new URL("/calendar",base).href);
  await page.getByRole("button",{name:"订阅日历",exact:true}).click();
  assert.equal(await page.getByLabel("日历订阅地址").inputValue(),base + "/calendar-events/subscription.ics");
  console.log("日历订阅地址、中文折行、来源标识和同任务改期 UID 去重通过");
} finally {
  await browser.close();
}
const dir = await mkdtemp(join(tmpdir(), "lifeos-rotation-"));
try {
  await writeFile(join(dir, "lifeos-backup-personal.json"), "keep");
  await api("/backup/setting", { dir, keepCount: 2, enabled: false });
  for (let i = 0; i < 3; i++) assert.equal((await api("/backup/run", {})).ok, true);
  const files = await readdir(dir);
  assert(files.includes("lifeos-backup-personal.json"));
  assert.equal(files.length, 3);
  for (const name of files.filter((s) => !s.includes("personal")))
    assert.deepEqual(JSON.parse(await readFile(join(dir, name), "utf8")).data, await dump());
  console.log("连续备份、保留数量、文件内容和非自动备份保护通过");
} finally {
  await rm(dir, { recursive: true, force: true });
}

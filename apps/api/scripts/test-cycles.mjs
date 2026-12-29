import assert from "node:assert/strict";
import {localDay} from "@lifeos/shared";
const base = process.argv[2];
if (!base || !/^http:\/\/localhost:\d+\/api$/.test(base) || base.includes(":8100/")) throw Error("请通过 with-test-instance.mjs 运行");
async function request(path, body, expected) {
  const res = await fetch(base + path, body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await res.json();
  assert.equal(expected ? res.status === expected : res.ok, true, path + " " + JSON.stringify(result));
  return result;
}
const { id } = await request("/projects", { name: "迭代验收" });
const project = "/projects/" + id;
const cycles = project + "/cycles";
const parent = await request("/tasks", { title: "导入阅读材料", projectId: id });
await request("/tasks/" + parent.id + "/split", { titles: ["解析", "预览"] });
const parts = (await request(project)).tasks.filter(t => t.parentId === parent.id);
assert.equal(parts.length, 2);
await request("/tasks/" + parent.id + "/split", { titles: ["额外", "额外"] }, 400);
await request("/tasks/" + parent.id + "/split", { titles: ["额外", "解析"] }, 400);
assert.equal((await request(project)).tasks.length, 3);
const dates = { startDay: "2025-12-28", endDay: "2026-01-03" };
const first = await request(cycles, { name: "首轮", ...dates });
await request(cycles, { name: "重复", ...dates }, 400);
const foreign = await request("/tasks", { title: "项目外" });
await request(cycles + "/assign", { ids: [parts[0].id, foreign.id], cycleId: first.id }, 400);
assert.ok((await request(project)).tasks.every(t => !t.cycleId));
await request(cycles + "/assign", { ids: parts.map(t => t.id), cycleId: first.id });
await request("/tasks/" + parts[0].id + "/toggle", {});
const close = cycles + "/" + first.id + "/finish";
const next = await request(close, { rollover: true, restart:"cadence" });
assert.equal(next.moved, 1);
await request(close, { rollover: true }, 400);
const data = await request(project);
assert.equal(data.cycles[1].startDay, "2026-01-04");
assert.equal(data.cycles[1].endDay, "2026-01-10");
assert.deepEqual(data.tasks.filter(t => t.cycleId === next.nextId).map(t => t.id), [parts[1].id]);
assert.ok(data.tasks.every(t => !t.dueDay));
await request("/tasks/" + parts[1].id + "/toggle", {});
assert.equal((await request(project)).cycles[0].snapshot.filter(t => t.doneAt).length, 1);
console.log("项目拆分、归属校验、跨年结转与历史快照通过");

const timeline = project + "/timeline";
const a = parts[0].id, b = parts[1].id;
const m = await request(project + "/milestones", {title:"交付"});
const range = {startDay:"2027-01-10", dueDay:"2027-01-12"};
await request(timeline, {changes:[{id:a,dates:range},{id:b,dates:range}], milestoneId:m.id});
const scheduled = (await request(project)).tasks;
assert.ok(scheduled.every(t => t.milestoneId === m.id));
assert.equal(scheduled.filter(t => t.startDay === range.startDay).length,2);
await request(timeline, {changes:[{id:a,dates:null},{id:foreign.id,dates:null}]},400);
await request(timeline, {changes:[{id:a,dates:{...range,dueDay:"2027-01-09"}}]},400);
assert.equal((await request(project)).tasks.find(t => t.id === a).startDay,range.startDay);
const originalTask = scheduled.find(t => t.id === a);
const moved = await request(timeline, { changes: [{
  id: a, dates: { startDay: "2027-01-30", dueDay: "2027-02-04" }, expectedUpdatedAt: originalTask.updatedAt,
}] });
const midweek = "/tasks/calendar?from=2027-01-31&to=2027-02-02";
assert(!(await request(midweek)).tasks.some(t => t.id === a));
assert.equal((await request(midweek + "&taskDisplay=range")).tasks.filter(t => t.id === a).length, 1);
await request(timeline, { changes: [{ id: a, dates: null, expectedUpdatedAt: originalTask.updatedAt }] }, 409);
await request(timeline, { changes: [{
  id: a, dates: { startDay: null, dueDay: originalTask.dueDay }, expectedUpdatedAt: moved.versions[0].updatedAt,
}] });
const restored = (await request(project)).tasks.find(t => t.id === a);
assert.equal(restored.startDay, null);
assert.equal(restored.dueDay, originalTask.dueDay);
const edges = timeline + "/links";
await request(edges, {taskId:a,predecessors:[parent.id],successors:[b]});
await request(edges, {taskId:b,predecessors:[a],successors:[parent.id]},400);
await request(edges, {taskId:a,predecessors:[foreign.id],successors:[]},400);
assert.deepEqual((await request(project)).tasks.find(t => t.id === b).predecessorIds,[a]);
await request(edges, {taskId:a,predecessors:[],successors:[]});
assert.ok((await request(project)).tasks.every(t=>!t.predecessorIds.length));
const legacyLink = await request("/links", {
  sourceType:"task", sourceId:a, targetType:"task", targetId:b, relation:"blocks",
});
assert.deepEqual((await request(project)).tasks.find(t=>t.id===b).predecessorIds,[a]);
await request(edges, {taskId:a, predecessors:[], successors:[b]});
const linkView = await request("/links?type=task&id=" + a);
assert.equal(linkView.filter(link => link.relation === "blocks" && link.entityId === b).length,1);
await request("/links",{sourceType:"task",sourceId:b,targetType:"task",targetId:a,relation:"blocks"},400);
assert((await request("/tasks/"+a)).doneAt);
assert.deepEqual((await request("/tasks/"+b)).blockedBy,[]);
await request("/tasks/"+a+"/toggle",{});
await request("/tasks/"+b+"/toggle",{});
assert.equal((await request("/tasks/"+b)).blockedBy[0].title,parts[0].title);
const currentLink = linkView.find(link => link.relation === "blocks" && link.entityId === b);
assert(currentLink.id < 0 || currentLink.id === legacyLink.id);
const unlinked = await fetch(base + `/links/dependencies/${a}/${b}`, {method:"DELETE"});
assert(unlinked.ok);
assert.deepEqual((await request(project)).tasks.find(t=>t.id===b).predecessorIds,[]);
assert.deepEqual((await request("/tasks/"+b)).blockedBy,[]);
console.log("时间线排期、里程碑继承、跨项目与循环依赖校验通过");

const target = await request("/projects", {name:"归集迁入"});
const source = await request("/projects", {name:"归集原项目"});
const sourcePath = "/projects/" + source.id;
const moveA = await request("/tasks", {title:"移动甲",projectId:source.id});
const moveSub = await request("/tasks", {title:"移动子项",parentId:moveA.id,notes:"保留备注",dueDay:"2027-01-17"});
const moveB = await request("/tasks", {title:"移动乙",projectId:source.id});
const remain = await request("/tasks", {title:"留在原项目",projectId:source.id});
await request(sourcePath + "/timeline/links", {taskId:moveSub.id,predecessors:[moveA.id],successors:[moveB.id,remain.id]});
const previewMove = {ids:[moveA.id,moveB.id],projectId:target.id};
const movePreview = await request("/tasks/project-transfer/preview", previewMove);
assert.equal(movePreview.affected,3);
assert.equal(movePreview.innerLinks,2);
assert.deepEqual(movePreview.broken.map(edge => edge.after.title),[remain.title]);
const moveRequest = await fetch(base + "/tasks/" + moveA.id, {
  method:"PATCH", headers:{"content-type":"application/json"}, body:JSON.stringify({projectId:target.id}),
});
assert.equal(moveRequest.status,409);
const patch = async (id, body, status = 200) => {
  const result = await fetch(base + "/tasks/" + id, {
    method:"PATCH", headers:{"content-type":"application/json"}, body:JSON.stringify(body),
  });
  assert.equal(result.status,status,await result.clone().text());
  return result.json();
};
await patch(moveA.id,{notes:"预览后修改"});
await request("/tasks/project-transfer", {...previewMove,expected:movePreview.expected},409);
const freshMove = await request("/tasks/project-transfer/preview",previewMove);
assert.equal((await request("/tasks/project-transfer",{...previewMove,expected:freshMove.expected})).moved,3);
const transferResult = await request("/projects/" + target.id);
assert.deepEqual(transferResult.tasks.find(t=>t.id===moveB.id).predecessorIds,[moveSub.id]);
const movedSub = transferResult.tasks.find(t=>t.id===moveSub.id);
assert.deepEqual(movedSub.predecessorIds,[moveA.id]);
assert.equal(movedSub.parentId,moveA.id);
assert.equal(movedSub.notes,"保留备注");
assert.equal(movedSub.dueDay,"2027-01-17");
assert.deepEqual((await request(sourcePath)).tasks.find(t=>t.id===remain.id).predecessorIds,[]);
console.log("跨项目批量移动预览、版本核对、断链确认、内部依赖和原任务内容保留通过");

const overLimit = Array.from({length:201}, (_, index)=>index + 1);
await request("/tasks/bulk-update",{ids:overLimit,done:true},400);
await request("/tasks/project-transfer/preview",{ids:overLimit,projectId:target.id},400);
await request(timeline,{changes:overLimit.map(id=>({id,dates:null}))},400);
await request(cycles+"/assign",{ids:overLimit,cycleId:null},400);
await request("/planning/move",{items:overLimit.map(id=>({id,version:new Date().toISOString(),dueDay:null,startDay:null}))},400);
console.log("批量状态、移动、排期、迭代分配和跨项目排期统一拒绝第 201 项");

const dayFromNow = delta => {
  const date=new Date();
  date.setDate(date.getDate()+delta);
  return localDay(date);
};
const batch = await request("/projects",{name:"迭代逐项结算"});
const path="/projects/"+batch.id+"/cycles";
const overdue=await request(path,{name:"久未结算",startDay:dayFromNow(-60),endDay:dayFromNow(-54)});
const nextPlanned=await request(path,{name:"近期",startDay:dayFromNow(5),endDay:dayFromNow(11)});
const later=await request(path,{name:"后续",startDay:dayFromNow(12),endDay:dayFromNow(18)});
const empty=await request(path,{name:"待取消",startDay:dayFromNow(20),endDay:dayFromNow(25)});
const root=await request("/tasks",{title:"上级",projectId:batch.id});
const pool=await request("/tasks",{title:"退回",parentId:root.id});
const carry=await request("/tasks",{title:"按计划结转",parentId:root.id});
const defer=await request("/tasks",{title:"延后",parentId:root.id});
await request(path+"/assign",{ids:[pool.id,carry.id,defer.id],cycleId:overdue.id});
await request(path+"/"+overdue.id+"/start",{});
await request(path+"/assign",{ids:[root.id],cycleId:empty.id});
await request(path+"/"+empty.id+"/cancel",{},409);
await request(path+"/assign",{ids:[root.id],cycleId:null});
await request(path+"/"+empty.id+"/cancel",{});
const settle=path+"/"+overdue.id+"/finish";
const original=await request(settle);
// Change recorded scope after preview. Stale submissions must leave all rows untouched.
await request(path+"/assign",{ids:[defer.id],cycleId:null});
await request(settle,{rollover:true,expected:original.expected},409);
await request(path+"/assign",{ids:[defer.id],cycleId:overdue.id});
await request(path+"/"+overdue.id+"/start",{});
const current=await request(settle);
await request(settle,{rollover:true,expected:current.expected,destinations:[{taskId:pool.id,target:null}]},409);
await request(settle,{rollover:true,expected:current.expected,destinations:[
  {taskId:pool.id,target:null,reason:"当前缺少反馈"},
  {taskId:carry.id,target:"next"},
  {taskId:defer.id,target:later.id},
]});
const after=await request("/projects/"+batch.id);
assert.equal(after.cycles.find(c=>c.id===overdue.id).opening.tasks.length,3);
for(const [task,cycleId] of [[pool,null],[carry,nextPlanned.id],[defer,later.id]])
  assert.equal(after.tasks.find(t=>t.id===task.id).cycleId,cycleId);
const history=(await request("/tasks/"+pool.id+"/cycle-history"))[0];
assert.equal(history.entry.parent.title,"上级");
assert.equal(history.entry.reason,"当前缺少反馈");
assert.equal(history.entry.destination,null);
const renamed=await fetch(base+"/tasks/"+pool.id,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({title:"当前新标题"})});
assert.equal(renamed.status,200);
assert.equal((await request("/tasks/"+pool.id+"/cycle-history"))[0].entry.title,"退回");
const historicalFixture = (await request("/backup/export")).data;
const liveTask = await request("/tasks/"+pool.id);
historicalFixture.cycles.push({id:10000,projectId:batch.id,name:"旧版可能关联快照",goal:"",
  startDay:"2020-01-01",endDay:"2020-01-07",closedAt:new Date().toISOString(),
  snapshot:JSON.stringify([{id:liveTask.id,title:liveTask.title,dueDay:liveTask.dueDay,doneAt:null}])});
await request("/backup/restore",{mode:"merge",data:historicalFixture});
const historical = await request("/tasks/"+pool.id+"/cycle-history");
assert.equal(historical.find(record=>record.id===overdue.id).match,"confirmed");
assert.equal(historical.find(record=>record.id===10000).match,"legacy");
const correctUrl=path+"/"+overdue.id+"/correct";
await request(correctUrl,{taskId:pool.id,expected:after.tasks.find(t=>t.id===pool.id).updatedAt,target:later.id},409);
const live=await request("/tasks/"+pool.id);
await request(correctUrl,{taskId:pool.id,expected:live.updatedAt,target:later.id});
assert.equal((await request("/tasks/"+pool.id)).cycleId,later.id);
const corrected=(await request("/projects/"+batch.id)).cycles.find(c=>c.id===overdue.id);
assert.equal(corrected.snapshot.find(task=>task.id===pool.id).destination,null);
assert.equal(corrected.corrections[0].to,"后续");
await request(path+"/"+nextPlanned.id+"/finish",{rollover:false},400);
const restartProject=await request("/projects",{name:"停用后重启"});
const restartPath="/projects/"+restartProject.id+"/cycles";
const oldCycle=await request(restartPath,{name:"旧轮",startDay:dayFromNow(-50),endDay:dayFromNow(-44)});
const action=await request("/tasks",{title:"下一步",projectId:restartProject.id,cycleId:oldCycle.id});
await request(restartPath+"/"+oldCycle.id+"/start",{});
await request(restartPath+"/assign",{ids:[action.id],cycleId:null});
const replacement=await request("/tasks",{title:"新范围",projectId:restartProject.id,cycleId:oldCycle.id});
await request(restartPath+"/"+oldCycle.id+"/start",{});
const restartUrl=restartPath+"/"+oldCycle.id+"/finish";
const restartPreview=await request(restartUrl);
assert.equal(restartPreview.proposed.today.startDay,localDay());
assert.equal(restartPreview.proposed.cadence.startDay,dayFromNow(-43));
const resumed=await request(restartUrl,{rollover:true,expected:restartPreview.expected});
assert.equal((await request("/tasks/"+replacement.id)).cycleId,resumed.nextId);
const restarted=(await request("/projects/"+restartProject.id)).cycles;
assert.equal(restarted.at(-1).startDay,localDay());
assert.deepEqual(restarted[0].opening.tasks.map(t=>t.id),[action.id]);
assert.deepEqual(restarted[0].snapshot.map(t=>t.id),[replacement.id]);
console.log("停用后重启、未来轮保护、空轮取消、开轮快照、逐项结转、过期预览、纠正记录与任务历史通过");

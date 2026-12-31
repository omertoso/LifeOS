import assert from "node:assert/strict";
import { test } from "node:test";
const base = process.argv[2];
assert.match(base, /^http:\/\/localhost:\d+\/api$/);
assert.notEqual(new URL(base).port, "8100");
async function api(path, data, expected = 200, method = data ? "POST" : "GET") {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
  const result = await r.json();
  assert.equal(r.status === 201 ? 200 : r.status, expected, path + " " + (result.message ?? r.status));
  return result;
}
let seq = 0;
const task = async (parentId, projectId) => (await api("/tasks", { title: "一致性 " + ++seq, parentId, projectId })).id;
const remove = async (id, table = "tasks") => (await api("/" + table + "/" + id, undefined, 200, "DELETE")).undoToken;
const restore = (token, code) => api("/recycle/" + token, {}, code);
const dump = async () => (await api("/backup/export")).data;
const edge = (sourceId, targetId) => api("/links", { sourceType: "task", targetType: "task", relation: "blocks", sourceId, targetId });
const batch = (ids, done) => api("/tasks/batch", { ids, done });

test("重复专注请求不能覆盖或静默丢弃修改", async () => {
  const dto = { taskId: await task(), started: new Date().toISOString(), seconds: 600, notes: "A", next: "B", complete: false };
  const save = (data, code) => api("/workbench/focus", data, code);
  const note = await save(dto);
  for (const change of [{ complete: true }, { notes: "C" }, { seconds: 601 }, { next: "D" }])
    await save({ ...dto, ...change }, 409);
  await api("/notes/" + note.id, { tags: "专注记录,摄影" }, 200, "PATCH");
  assert.equal((await save(dto)).id, note.id);
  await api("/notes/" + note.id, { body: "修改后的正文" }, 200, "PATCH");
  assert.equal((await save(dto)).id, note.id);
});
test("合并前检查两类依赖的并集", async () => {
  const a = await task(), b = await task();
  await edge(a,b);
  const tasks = (await dump()).tasks.filter(t => [a,b].includes(t.id));
  const data = { tasks, taskDependencies: [{ beforeId: b, afterId: a }] };
  for (const path of ["preview","restore"]) await api("/backup/" + path, { mode: "merge", data }, 400);
});
test("恢复项目时不得留下跨项目子任务", async () => {
  const p = await api("/projects", { name: "恢复项目" });
  const a = await task(undefined,p.id), token = await remove(p.id,"projects"), b = await task(a);
  await restore(token,409);
  await remove(b);
  await restore(token);
  await api("/backup/preview", {mode:"replace",data:await dump()});
});
test("恢复检查深度", async () => {
  const a = await task();
  let leaf = a;
  for (let i=1;i<6;i++) leaf = await task(leaf);
  const token = await remove(a), extra = await task(leaf);
  await restore(token,409);
  await remove(extra);
  await restore(token);
});
test("恢复不得产生未确认的完成例外", async () => {
  const a = await task(), b = await task(a);
  await batch([a,b],true);
  const token = await remove(a);
  await batch([b],false);
  await restore(token,409);
  await batch([b],true);
  await restore(token);
});
test("恢复前检查重新连接的阻塞关系", async () => {
  const a = await task(), b = await task(), c = await task();
  await edge(a,b); await edge(b,c);
  const token = await remove(b);
  await edge(c,a);
  await restore(token,409);
});
test("撤销失败后在有效期内仍能重试，成功后不能重复使用", async () => {
  const a = await task(), b = await task(a);
  await batch([a,b],true);
  const {token} = await batch([b],false);
  const extra = await task(a), path = "/tasks/batch/" + token + "/undo";
  await api(path,{},409);
  await remove(extra);
  await api(path,{});
  await api(path,{},409);
});

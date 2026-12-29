import assert from "node:assert/strict";
const url = process.argv[2];
assert.match(url, /^http:\/\/localhost:\d+\/api$/);
assert(!url.includes(":8100/"));
const call = (path, data) => fetch(url + path, data && {
  method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(data),
});
async function api(path, data) {
  const result = await call(path, data);
  assert(result.ok, path + " " + result.status);
  return result.json();
}
const dump = async () => (await api("/backup/export")).data;
const empty = await dump();
assert(Object.values(empty).every(rows => !rows.length), "需要空白测试库");
const {id:projectId} = await api("/projects", { name:"原项目" });
const task = await api("/tasks", { title:"不可丢失", projectId });
await api("/tasks", { title:"拆解", parentId:task.id });
await api("/notes", {title:"项目经验", body:"正文",projectId});
const before = await dump();
assert.equal(before.entityLinks.length,1);
for(const mode of ["replace","merge"]) {
  const damaged = structuredClone(before);
  damaged.projects[0].name = "错误的归属";
  damaged.tasks.push({...damaged.tasks[0],id:300});
  if(mode === "replace") damaged.entityLinks[0].invalidField = true;
  const res = await call("/backup/restore",{mode,data:damaged});
  assert(!res.ok,"应拒绝错误数据");
  assert.deepEqual(await dump(),before,mode+" 失败必须完整回滚");
  console.log(mode+" 回滚通过");
}
assert(!(await call("/backup/restore",{mode:"replace",data:{}})).ok);
assert.deepEqual(await dump(),before);
await api("/tasks",{title:"恢复后应移除"});
await api("/backup/restore",{mode:"replace",data:before});
assert.deepEqual(await dump(),before);
console.log("正常恢复和完整性验证通过");

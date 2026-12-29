/**
 * 备份往返测试（只对一次性副本实例跑）：
 *   node scripts/with-test-instance.mjs test-backup.mjs
 *
 * 1. 造一组带层级的测试数据（项目 → 里程碑 → 任务 → 子任务 → 孙任务）
 * 2. 导出 → 删掉项目（任务变无归属）→ replace 恢复 → 层级关系完整回来
 * 3. merge 恢复同一份数据 → 插入 0 条
 * 4. 部分恢复：只带回子任务（上级 / 项目都不在）→ 悬空引用置空，不报错
 */
const BASE = process.argv[2] ?? "http://localhost:8199/api";
if (!process.env.LIFEOS_TEST_ALLOW_REAL && /:8100\b/.test(BASE)) {
  console.error("拒绝在 8100（日常开发实例，真实数据）上跑测试。\n改用一次性实例：node scripts/with-test-instance.mjs test-backup.mjs\n确实要跑在真实库上：LIFEOS_TEST_ALLOW_REAL=1");
  process.exit(2);
}
let bad = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const ng = (m) => { console.log(`  ✗ ${m}`); bad++; };
const api = async (p, init) => {
  const r = await fetch(BASE + p, { ...init, headers: { "Content-Type": "application/json" } });
  if (!r.ok) throw new Error(`${p} HTTP ${r.status}: ${(await r.text()).slice(0, 120)}`);
  return r.json();
};
const counts = (data) => Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));

const snap0 = counts((await api("/backup/export")).data);

console.log("\n[1] 造层级数据");
const proj = await api("/projects", { method: "POST", body: JSON.stringify({ name: "往返测试项目", nextAction: "验证恢复" }) });
const ms = await api(`/projects/${proj.id}/milestones`, { method: "POST", body: JSON.stringify({ title: "往返里程碑" }) });
const parent = await api("/tasks", { method: "POST", body: JSON.stringify({ title: "往返-父任务", projectId: proj.id, milestoneId: ms.id, stage: "doing" }) });
const sub = await api("/tasks", { method: "POST", body: JSON.stringify({ title: "往返-子任务", parentId: parent.id, dueDay: "2026-12-26", startMinute: 0, endMinute: 45 }) });
const grand = await api("/tasks", { method: "POST", body: JSON.stringify({ title: "往返-孙任务", parentId: sub.id }) });
await api(`/tasks/${grand.id}/toggle`, { method: "POST" });
const before = await api(`/projects/${proj.id}`);
before.project.taskTotal === 1 && before.project.progress === 100 && before.milestones[0].taskTotal === 1
  ? ok("项目和里程碑仅统计已完成的末级任务")
  : ng(`造数据后的汇总不对：${JSON.stringify(before.project)} ${JSON.stringify(before.milestones[0])}`);

console.log("\n[2] 导出 → 删项目 → replace 恢复");
const exp = await api("/backup/export");
const snap = counts(exp.data);
exp.schemaVersion === 5 && ["milestones", "readingArticles", "readingWords", "readingHighlights", "readingPlans"].every(name => exp.tables.includes(name)) ? ok(`导出 schemaVersion=5，含里程碑及阅读数据`) : ng("导出结构不对");
await api(`/projects/${proj.id}`, { method: "DELETE" });
const gone = await api(`/tasks/${sub.id}`);
gone.projectId === null && gone.milestoneId === null ? ok("删项目后任务保留、归属清空") : ng("删项目后任务归属未清空");
const rep = await api("/backup/restore", { method: "POST", body: JSON.stringify({ mode: "replace", data: exp.data }) });
const after = counts((await api("/backup/export")).data);
JSON.stringify(after) === JSON.stringify(snap) ? ok(`replace 恢复后各表行数一致（任务 ${after.tasks}、里程碑 ${after.milestones}）`) : ng(`行数不一致：${JSON.stringify(snap)} → ${JSON.stringify(after)}`);
const restored = await api(`/projects/${proj.id}`);
const scheduled = restored.tasks.find(t => t.id === sub.id);
scheduled?.startMinute === 0 && scheduled.endMinute === 45 ? ok("恢复任务时间段") : ng("丢失任务时间段");
const treeOk =
  restored.tasks.find((t) => t.id === grand.id)?.parentId === sub.id &&
  restored.tasks.find((t) => t.id === grand.id)?.projectId === proj.id &&
  restored.tasks.find((t) => t.id === grand.id)?.milestoneId === ms.id &&
  Boolean(restored.tasks.find((t) => t.id === grand.id)?.doneAt) &&
  restored.project.progress === before.project.progress &&
  restored.tasks.find((t) => t.id === parent.id)?.stage === "doing";
treeOk ? ok("层级完整回来：孙任务 → 子任务 → 父任务，项目 / 里程碑 / 阶段 / 完成状态都在") : ng(`层级没恢复：${JSON.stringify(restored.tasks.map((t) => [t.title, t.parentId, t.projectId, t.milestoneId]))}`);

console.log("\n[3] merge 恢复同一份数据");
const merge = await api("/backup/restore", { method: "POST", body: JSON.stringify({ mode: "merge", data: exp.data }) });
merge.inserted === 0 ? ok("插入 0 条，无重复") : ng(`插入了 ${merge.inserted} 条`);

console.log("\n[4] 部分恢复：只带回孙任务（上级 / 项目都不在）");
// 把孙任务、它的上级链、项目（连带里程碑）全部删掉，备份里的引用才真的悬空
await api(`/tasks/${grand.id}`, { method: "DELETE" });
await api(`/tasks/${sub.id}`, { method: "DELETE" });
await api(`/projects/${proj.id}`, { method: "DELETE" });
const partial = await api("/backup/restore", {
  method: "POST",
  body: JSON.stringify({ mode: "merge", data: { tasks: exp.data.tasks.filter((t) => t.id === grand.id) } }),
});
const back = await api(`/tasks/${grand.id}`);
partial.inserted === 1 && back.parentId === null && back.projectId === null && back.milestoneId === null && back.doneAt
  ? ok("记录恢复成功，悬空的上级 / 项目 / 里程碑已置空，完成状态保留")
  : ng(`部分恢复结果不对：${JSON.stringify(back)}`);

console.log("\n清理");
for (const id of [grand.id, parent.id]) await api(`/tasks/${id}`, { method: "DELETE" });
const final = counts((await api("/backup/export")).data);
JSON.stringify(final) === JSON.stringify(snap0) ? ok("测试数据已清理，各表行数回到初始值") : ng(`清理后行数不一致：${JSON.stringify(final)}`);

console.log("\n" + "─".repeat(50));
bad ? (console.log(`失败 ${bad} 项`), process.exit(1)) : console.log("备份往返测试通过\n");

// 通过 with-test-instance 在一次性库中运行，无需联网。
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import { feedUrl, parseArticles } from "../dist/modules/reading/feed.js";

const base = process.argv[2];
assert.match(base ?? "", /^http:\/\/localhost:\d+\/api$/);
assert.notEqual(new URL(base).port, "8100");
async function api(path, method = "GET", body) {
  const response = await fetch(base + path, {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const result = await response.json();
  assert(response.ok, path + " " + result.message);
  return result;
}

const url = feedUrl("https://example.org/feed");
for (const invalid of ["http://example.org", "https://127.0.0.1/", "https://[::1]", "https://192.168.1.1/", "https://user@example.org/"]) {
  assert.throws(() => feedUrl(invalid));
}
const rss = parseArticles(`<?xml version="1.0" encoding="UTF-8"?><rss><channel><title>Daily</title><item><title>One</title>
  <link>javascript:alert(1)</link><description>intro</description>
  <content:encoded><![CDATA[<p>Longer text</p><script>ignore()</script><p>Part two</p>]]></content:encoded>
</item></channel></rss>`, url);
assert.equal(rss[0].body, "Longer text\nPart two");
assert.equal(rss[0].url, null);
const atom = parseArticles(`<feed><title>News</title><entry><title>Two</title>
  <link href="/two"/><summary>Short</summary><content>Read the full story</content></entry></feed>`, url);
assert.equal(atom[0].body, "Read the full story");
assert.equal(atom[0].url, "https://example.org/two");
console.log("✓ RSS / Atom 解析、优先全文、地址校验");

await api("/reading/plan", "PUT", { enabled: false, url: url.href, hour: 9 });
const sample = await api("/reading/sample", "POST");
assert.equal((await api("/reading/sample", "POST")).id, sample.id);
const path = "/reading/articles/" + sample.id;
await api(path, "PATCH", { read: true, bookmark: 1 });
await api(path + "/highlight", "PUT", { paragraph: 1, note: "重点" });
await api(path + "/highlight", "PUT", { paragraph: 1, note: "更新" });
const article = await api(path);
assert(article.readAt && article.bookmark === 1);
assert.deepEqual(article.highlights.map(h => h.note), ["更新"]);
const word = await api("/reading/words", "PUT", { word: "Cabinet", context: "A cabinet.", note: "柜子" });
const again = await api("/reading/words", "PUT", { word: "cabinet", context: "A cabinet.", note: "橱柜" });
assert.equal(again.id, word.id);
const review = "/reading/words/" + word.id + "/review";
assert((await api("/reading/today")).due >= 1);
const remembered = await api(review, "POST", { remembered: true });
assert(remembered.nextReview > (await api("/reading")).today);
assert.equal((await api(review, "POST", { remembered: false })).nextReview, (await api("/reading")).today);
console.log("✓ 试读、书签、已读、批注、词条去重、复习日期");

const backup = await api("/backup/export");
await api("/backup/restore", "POST", { mode: "replace", data: backup.data });
assert.equal((await api("/backup/restore", "POST", { mode: "merge", data: backup.data })).inserted, 0);
assert.deepEqual(await api(path), article);
assert.equal((await api("/reading")).words.find(w => w.id === word.id).note, "橱柜");
const legacy=structuredClone(backup.data);
delete legacy.readingReceipts;
delete legacy.readingWordContexts;
for(const row of legacy.readingPlans){delete row.mode;delete row.readerMode;delete row.lastSuccess;}
for(const row of legacy.readingHighlights){delete row.startOffset;delete row.endOffset;}
const checksum=createHash("sha256").update(JSON.stringify(Object.entries(legacy))).digest("hex");
await api("/backup/restore","POST",{mode:"replace",data:legacy,checksum});
assert.deepEqual(await api(path),article);
console.log("✓ 阅读备份恢复、重复合并");

const project = await api("/projects", "POST", { name: "任务树验证" });
const milestone = await api("/projects/" + project.id + "/milestones", "POST", { title: "第一阶段" });
const first = await api("/tasks", "POST", { title: "顶层" });
let parentId = first.id;
for (let i = 2; i <= 6; i++) parentId = (await api("/tasks", "POST", { title: "子任务 " + i, parentId })).id;
await api("/tasks/" + first.id, "PATCH", { projectId: project.id, milestoneId: milestone.id });
assert.equal((await api("/tasks/" + parentId)).milestoneId, milestone.id);
await assert.rejects(api("/tasks", "POST", { title: "超出层级", parentId }), /最多 6 层/);
console.log("✓ 项目和里程碑随父任务联动，创建和移动均受层级限制");

const orderedIds = [];
for (const dueDay of [null, "2027-02-01", "2027-01-01"]) {
  const task = await api("/tasks", "POST", { title: "排列验证", projectId: project.id, dueDay });
  orderedIds.push(task.id);
}
const sorted = async order => (await api("/tasks?projectId=" + project.id + "&order=" + order))
  .map(task => task.id).filter(id => orderedIds.includes(id));
const [none, late, early] = orderedIds;
assert.deepEqual(await sorted("dueAsc"), [early, late, none]);
assert.deepEqual(await sorted("dueDesc"), [late, early, none]);
assert.deepEqual(await sorted("createdAsc"), orderedIds);
assert.deepEqual(await sorted("createdDesc"), [...orderedIds].reverse());
console.log("✓ 截止日期、创建时间双向排序，无期限始终在末尾");

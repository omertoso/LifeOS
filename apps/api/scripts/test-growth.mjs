import assert from "node:assert/strict";
import { RenewalNotifier } from "../dist/modules/renewals/webhook.js";
import { parseArticles } from "../dist/modules/reading/feed.js";
import { localDay } from "@lifeos/shared";
const base = process.argv[2];
assert.match(base ?? "", /^http:\/\/localhost:\d+\/api$/);
assert.notEqual(new URL(base).port,"8100");
async function api(path, body, method=body?"POST":"GET") {
  const res=await fetch(base+path,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  assert.ok(res.ok,path+" "+res.status);
  return res.json();
}
const project = await api("/projects",{name:"英语积累"});
const goal = await api("/goals",{objective:"读懂技术文章",title:"精读 10 篇",targetValue:10,projectId:project.id});
const note = await api("/notes",{title:"项目经验",projectId:project.id,inbox:false});
const linked=await api("/links?type=project&id="+project.id);
assert.ok(linked.some(l=>l.type==="goal"&&l.title===goal.title));
assert.ok(linked.some(l=>l.type==="note"&&l.title===note.title));
assert.ok((await api("/notes?view=project")).some(n=>n.id===note.id));
assert.ok((await api("/notes?view=personal")).some(n=>n.id===note.id));
for(const kind of ["weekly","monthly"]){
  const {periodKey}=await api("/reports?kind="+kind);
  const r=await api("/reports/reflection",{kind,periodKey,content:"记录"});
  const updated=await api("/reports/reflection",{kind,periodKey,content:"更新"});
  assert.equal(r.noteId,updated.noteId);
  assert.equal((await api("/reports/archive",{kind,periodKey})).noteId,r.noteId);
  assert.ok((await api("/notes?view=reports")).find(n=>n.id===r.noteId)?.body.includes("更新"));
}
assert.equal(parseArticles("<rss><item><title>新文章</title><description>中文内容</description></item></rss>",new URL("https://example.org"))[0].body,"中文内容");
for (const label of ["科技","阅读"]) await api("/reading/plans",{label,enabled:false,hour:8,url:"https://example.org/"+label});
assert.ok((await api("/reading/catalog")).plans.length>=2);
const invalid = await fetch(base+"/renewal-webhook/test",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({url:"https://127.0.0.1/test",mode:"http"})});
assert.equal(invalid.status,400);
const receipts = new Map();
const today = localDay();
const next = new Date(); next.setDate(next.getDate()+1);
const fake={
  renewalHook:{findUnique:async()=>({url:"https://example.org",receiptMode:"http"}), updateMany:async()=>{}},
  renewal:{findMany:async()=>[today,localDay(next)].map((dueDay,id)=>({id,dueDay,name:"模拟",remindDaysBefore:1,note:"private"}))},
  renewalDelivery:{
    findUnique:async({where})=>receipts.get(where.key),
    upsert:async({where,create,update})=>receipts.set(where.key,receipts.has(where.key)?{...receipts.get(where.key),...update}:create),
  },
};
const service = new RenewalNotifier(fake);
let attempts=0;
const delivered=[];
service.send=async(_,body)=>{if(!attempts++)throw Error("offline");delivered.push(body)};
await service.tick();
await service.tick();
assert.equal(attempts,2);
for (const record of receipts.values()) {
  if (record.status === "failed") record.sentAt = new Date(0);
}
await service.tick();
await service.tick();
assert.equal(attempts,3);
assert.deepEqual(delivered.map(d=>d.event),["renewal.upcoming","renewal.due"]);
assert.ok(delivered.every(d=>!("note" in d)));
console.log("OKR、项目知识、周月报归档、多源 RSS、Webhook 拒绝内网、模拟重试和去重通过");

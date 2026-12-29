import assert from "node:assert/strict";
import {createRequire} from "node:module";
import { localDay } from "@lifeos/shared";

const base=process.argv[2];
assert.match(base,/^http:\/\/localhost:\d+\/api$/);
assert.notEqual(new URL(base).port,"8100");
async function api(path,method="GET",data,expected=method==="POST"?201:200){
  const response=await fetch(base+path,{method,headers:{"Content-Type":"application/json"},body:data===undefined?undefined:JSON.stringify(data)});
  const payload=await response.json();
  assert.equal(response.status,expected,path+" "+JSON.stringify(payload));
  return payload;
}
const add=(name,dueDay,options={})=>api("/renewals","POST",{name,dueDay,...options});
const done=(row,expectedDay)=>api("/renewals/"+row.id+"/renewed","POST",{expectedDay});
const month=await add("月末","2027-01-31",{calendarPeriod:"month"});
assert.equal((await done(month,"2027-01-31")).dueDay,"2027-02-28");
await api("/renewals/"+month.id+"/renewed","POST",{expectedDay:"2027-01-31"},409);
assert.equal((await done(month,"2027-02-28")).dueDay,"2027-03-31");
const year=await add("闰年","2028-02-29",{calendarPeriod:"year"});
let yearDay=year.dueDay;
for(const date of ["2029-02-28","2030-02-28","2031-02-28","2032-02-29"]){
  yearDay=(await done(year,yearDay)).dueDay;
  assert.equal(yearDay,date);
}
const fixed=await add("固定天数","2027-02-25",{cycleDays:10});
assert.equal((await done(fixed,fixed.dueDay)).dueDay,"2027-03-07");
const once=await add("一次性事项","2020-01-01");
assert.equal((await done(once,once.dueDay)).rolled,false);
const [history]=await api("/renewals/history");
assert.equal(history.dueDay,once.dueDay);
assert(history.completedAt);
await done(once,once.dueDay);
assert.equal((await api("/renewals/history"))[0].completedAt,history.completedAt);
const original=(await api("/backup/export")).data;
await api("/backup/restore","POST",{data:original,mode:"replace"});
assert.equal((await api("/renewals/history"))[0].completedAt,history.completedAt);
await api("/renewals/"+once.id+"/reopen","POST",{});
assert.equal((await api("/renewals/history")).length,0);
assert((await api("/renewals")).some(row=>row.id===once.id));
console.log("月底、闰年、旧固定天数、重复提交、办理历史、备份恢复及撤销通过");

const offset=n=>{const d=new Date();d.setDate(d.getDate()+n);return localDay(d)};
const late=await add("离线后补发",offset(-2),{note:"私人备注"});
const reschedule=await add("业务拒收后重试",offset(1));
const tooOld=await add("已超补发期",offset(-8));
const hook="/renewal-webhook";
const first={url:"https://renewal-first.example/receive",mode:"code"};
await api(hook+"/test","POST",{...first,url:"https://renewal-first.example/reject"},502);
await api(hook,"PUT",{...first,token:"d1427377-f82c-421b-aa3a-c67a13c2f8e6"},409);
async function enable(config,replay=[]){
  const trial=await api(hook+"/test","POST",config);
  return api(hook,"PUT",{...config,token:trial.token,replay});
}
async function waitFor(condition){
  for(let i=0;i<40;i++){
    const state=await api(hook);
    if(condition(state))return state;
    await new Promise(r=>setTimeout(r,100));
  }
  throw Error("投递状态未达到预期");
}
await enable(first);
let state=await waitFor(s=>s.attempts?.some(r=>r.id===reschedule.id&&r.status==="failed"));
assert.equal(state.attempts.find(r=>r.id===late.id).status,"sent");
assert.equal(state.attempts.find(r=>r.id===late.id).event,"renewal.due");
assert(!state.attempts.some(r=>r.id===tooOld.id));
const rejected=state.attempts.find(r=>r.id===reschedule.id);
assert(rejected.retryAt);
await api(hook+"/retry","POST",{key:rejected.key});
state=await waitFor(s=>s.attempts?.some(r=>r.id===reschedule.id&&r.status==="sent"));
const old=state.attempts.find(r=>r.id===late.id);
const previouslySent=state.attempts.find(r=>r.key===rejected.key);
const second={url:"https://renewal-second.example/receive",mode:"code"};
await enable(second,[old.key]);
state=await waitFor(s=>s.sentAt&&s.attempts?.every(r=>r.status==="sent"));
assert.equal(state.attempts.find(r=>r.key===rejected.key).at,previouslySent.at);
assert(state.attempts.find(r=>r.key===old.key).at>=old.at);
await enable({url:"https://renewal-third.example/receive",mode:"code"});
await new Promise(r=>setTimeout(r,200));
state=await api(hook);
assert(state.attempts.every(r=>r.status==="sent"));
assert.equal(state.sentAt,null);
await api(hook,"DELETE");
console.log("匿名试发、确认启用、业务回执、逐项重试、离线补发及换地址去重通过");

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||"playwright");
const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL});
try{
  const page=await browser.newPage({viewport:{width:375,height:820},serviceWorkers:"block"});
  page.setDefaultTimeout(6000);
  await page.goto(new URL("/renewals",base).href);
  await page.getByRole("button",{name:"Webhook",exact:true}).focus();
  await page.keyboard.press("Enter");
  const dialog=page.getByRole("dialog");
  const confirm=dialog.getByRole("button",{name:"确认启用"});
  assert(await confirm.isDisabled());
  await dialog.getByLabel("接收地址").fill(first.url);
  await dialog.getByLabel("回执规则").selectOption("code");
  await dialog.getByText("查看匿名试发内容").click();
  await dialog.getByText(/示例事项/).waitFor();
  await dialog.getByRole("button",{name:"匿名试发"}).click();
  await dialog.getByText(/回执检查通过/).waitFor();
  await confirm.click();
  await page.getByRole("button",{name:/Webhook · 已启用/}).waitFor();
  await page.getByText("办理历史",{exact:true}).click();
  await page.locator("details").filter({hasText:"办理历史"}).getByText("暂无已处理的事项。").waitFor();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
} finally {await browser.close()}
await api(hook,"DELETE");
console.log("窄屏匿名试发、显式确认及办理历史浏览通过");

import assert from "node:assert/strict";
import {createRequire} from "node:module";
const base=process.argv[2];
assert.match(base,/^http:\/\/localhost:\d+\/api$/);
assert.notEqual(new URL(base).port,"8100");
async function api(path,body){
  const result=await fetch(base+path,body===undefined?undefined:{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)
  });
  const data=await result.json();
  assert(result.ok,path+" "+JSON.stringify(data));
  return data;
}
const project=await api("/projects",{name:"历史收支项目"});
const {data}=await api("/backup/export");
const at="2027-02-28T12:00:00.000Z";
for(let id=1;id<=201;id++)data.ledgerEntries.push({
  id,projectId:project.id,kind:id===201?"income":"expense",cents:id===201?30000:100,
  category:"项目成本",memo:id===1?"最早的项目账目":null,spentOn:"2027-02-28",createdAt:at
});
for(let id=1;id<=61;id++)data.diaryEntries.push({
  id,day:id===1?"2027-02-01":"2027-02-28",heading:id===1?"月初日记":"同月记录 "+id,
  body:"历史记录",createdAt:at,updatedAt:at,
});
data.diaryEntries.push({id:62,day:"2027-01-11",heading:"更早月份",body:"一月",createdAt:at,updatedAt:at});
await api("/backup/restore",{data,mode:"replace"});
const first=await api(`/projects/${project.id}/ledger`);
assert.equal(first.total,201);
assert.equal(first.items.length,60);
assert.equal(first.expenseCents,20000);
assert.equal(first.incomeCents,30000);
assert.equal((await api(`/projects/${project.id}/ledger?page=4`)).items.at(-1).id,1);
assert.equal((await api(`/projects/${project.id}?includeEntries=0`)).entries.length,0);
assert.equal((await api("/diary?month=2027-02&page=2")).total,61);
assert.deepEqual((await api("/diary?month=2027-02&page=2")).items.map(row=>row.id),[1]);
assert.deepEqual(await api("/diary/months"),["2027-02","2027-01"]);

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||"playwright");
const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL});
try{
  const page=await browser.newPage({viewport:{width:850,height:820},serviceWorkers:"block"});
  page.setDefaultTimeout(6000);
  await page.goto(new URL("/projects/"+project.id,base).href);
  await page.getByRole("button",{name:"项目详情",exact:true}).click();
  const ledger=page.getByRole("navigation",{name:"项目收支分页"});
  await page.getByText(/201 笔/).waitFor();
  for(let current=2;current<=4;current++){
    await ledger.getByRole("button",{name:"下一页"}).focus();
    await page.keyboard.press("Enter");
    await ledger.getByText(`第 ${current} / 4 页`).waitFor();
  }
  await page.getByText(/最早的项目账目/).waitFor();
  await page.goto(new URL("/diary",base).href);
  await page.getByRole("button",{name:"2027-02",exact:true}).click();
  const diary=page.getByRole("navigation",{name:"日记分页"});
  await page.getByText("61 篇",{exact:true}).waitFor();
  await diary.getByRole("button",{name:"下一页"}).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button",{name:/月初日记/}).click();
  assert.equal(await page.locator("#diary-title").inputValue(),"月初日记");
} finally {await browser.close()}
console.log("201 笔项目收支全量汇总、早期账目定位、61 篇同月日记与键盘翻页通过");

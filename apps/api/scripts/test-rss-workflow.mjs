import assert from "node:assert/strict";
import {createRequire} from "node:module";

const base=process.argv[2];
assert.match(base,/^http:\/\/localhost:\d+\/api$/);
assert.notEqual(new URL(base).port,"8100");
async function api(path,method="GET",body){
  const result=await fetch(base+path,{method,headers:{"content-type":"application/json"},body:JSON.stringify(body)});
  const data=await result.json();
  assert(result.ok,path+" "+JSON.stringify(data));
  return data;
}
const subscribe=(source,label,mode,readerMode)=>api("/reading/plans","POST",{
  url:`https://rss-${source}.example/feed`,label,mode,readerMode,enabled:true,hour:23,
});
const slow=await subscribe("slow","慢源","all","plain");
const all=await subscribe("all","普通资讯","all","plain");
const daily=await subscribe("daily","英语精选","daily","study");
const empty=await subscribe("empty","空订阅","all","plain");
const invalid=await subscribe("invalid","无效订阅","all","plain");
const from=plan=>api("/reading/articles?source="+plan.id);
let finished=false;
const syncing=api("/reading/sync","POST").finally(()=>{finished=true});
while(!(await from(all)).total&&!finished)await new Promise(r=>setTimeout(r,30));
assert(!finished,"慢源失败前普通源应独立入库");
await syncing;
let catalog=await api("/reading/catalog");
assert.equal(catalog.received,10);
assert.equal((await from(daily)).total,1);
assert(catalog.plans.find(p=>p.id===slow.id).lastError);
assert(catalog.plans.find(p=>p.id===invalid.id).lastError.includes("RSS"));
assert.equal(catalog.plans.find(p=>p.id===empty.id).lastError,null);
assert(catalog.plans.find(p=>p.id===empty.id).lastSuccess);
const articles=(await from(all)).items;
const linked=articles.find(a=>a.title==="只有标题的条目");
assert.equal((await from(daily)).items[0].id,linked.id);
const linkedDetails=await api("/reading/articles/"+linked.id);
assert.equal(linkedDetails.body,"");
assert(linkedDetails.url);
await api("/reading/articles/"+linked.id,"PATCH",{read:true});
assert((await from(daily)).items[0].readAt);
await api("/reading/sync","POST");
assert.equal((await from(all)).total,10);
assert.equal((await from(daily)).total,1);
assert.equal((await api("/reading/catalog")).plans.find(p=>p.id===all.id).lastError,null);
console.log("全量收取、每日精选、仅链接条目、共享已读、空更新与慢源隔离通过");

const [first,second]=articles.filter(a=>a.id!==linked.id);
const rangePath=`/reading/articles/${first.id}/highlight`;
const mark=await api(rangePath,"PUT",{paragraph:0,startOffset:0,endOffset:7,note:"第一处"});
const other=await api(rangePath,"PUT",{paragraph:0,startOffset:8,endOffset:14,note:"第二处"});
assert.notEqual(mark.id,other.id);
await api("/reading/highlights/"+mark.id,"DELETE");
assert.deepEqual((await api("/reading/articles/"+first.id)).highlights.map(h=>h.id),[other.id]);
const addWord=article=>api("/reading/words","PUT",{word:"cabinet",context:"Cabinet.",note:"柜子",
  location:{articleId:article.id,paragraph:0,offset:0}});
const word=await addWord(first);
assert.equal((await addWord(second)).id,word.id);
await addWord(first);
assert.equal((await api("/reading/words/"+word.id)).contexts.length,2);
const snapshot=(await api("/backup/export")).data;
assert.equal(snapshot.readingReceipts.length,11);
assert.equal(snapshot.readingWordContexts.length,2);
for(let i=0;i<220;i++){
  snapshot.readingArticles.push({id:5000+i,title:"历史条目 "+i,sourceKey:"fixture-"+i,source:"夹具",body:"旧记录"});
  snapshot.readingWords.push({id:5000+i,word:"archive"+i,note:"历史词条",context:"",nextReview:"2000-01-01",level:0});
}
await api("/backup/restore","POST",{mode:"replace",data:snapshot});
assert.equal((await api("/reading/articles")).items.length,20);
assert.equal((await api("/reading/words")).items.length,30);
assert.equal((await api("/reading/words?due=1")).items.length,10);
catalog=await api("/reading/catalog");
assert.equal(catalog.words,221);
assert(!("articles" in catalog));
assert.equal((await api("/reading/words/"+word.id)).contexts.length,2);
assert.equal((await from(daily)).total,1);
console.log("段内独立批注、多语境去重、备份恢复及首包分页上限通过");

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||"playwright");
const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL});
try{
  const page=await browser.newPage({viewport:{width:375,height:820},serviceWorkers:"block"});
  page.setDefaultTimeout(6000);
  const get=url=>page.goto(new URL(url,base).href);
  await get("/reading?article="+first.id);
  const content=page.locator("#para-0-text");
  await content.waitFor();
  assert.equal(await content.locator("button.reader-token").count(),0);
  await content.evaluate(el=>{
    const range=document.createRange();
    range.setStart(el.firstChild,0);range.setEnd(el.firstChild,7);
    window.getSelection().removeAllRanges();window.getSelection().addRange(range);
  });
  await page.getByRole("button",{name:"批注第 1 段"}).click();
  const dialog=page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("浏览器段内选择");
  await dialog.getByRole("button",{name:/保存高亮/}).click();
  await page.getByRole("button",{name:/浏览器段内选择/}).waitFor();
  assert.equal((await api("/reading/articles/"+first.id)).highlights.find(h=>h.note==="浏览器段内选择").endOffset,7);
  const search = await api("/search?scope=workbench&q=" + encodeURIComponent("浏览器段内选择"));
  const hits = search.groups.find(group => group.type === "reading").items;
  assert.equal(hits.length, 1);
  assert.equal(hits[0].route, `/reading?article=${first.id}&paragraph=0`);
  await get(hits[0].route);
  await page.locator("#para-0.marked").waitFor();

  const studySource = await api("/reading/plans","POST",{
    url:"https://rss-all.example/english",label:"同文英文精读",mode:"all",readerMode:"study",enabled:true,hour:23,
  });
  await api("/reading/sync","POST");
  assert((await from(studySource)).items.some(item=>item.id===first.id));
  await page.reload();
  const chooseArticle = async source => {
    await page.getByRole("button",{name:source,exact:true}).click();
    await page.locator(".reader-archive").getByRole("button",{name:new RegExp(first.title)}).click();
    await content.waitFor();
  };
  await chooseArticle("同文英文精读");
  const studyWord = content.getByRole("button",{name:"number",exact:true});
  await studyWord.focus();
  await page.keyboard.press("Enter");
  await dialog.getByLabel("单词释义").fill("数字");
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Enter" : "Control+Enter");
  await dialog.waitFor({state:"hidden"});
  assert((await api("/reading/words?q=number")).items.some(item=>item.word==="number"&&item.note==="数字"));
  await chooseArticle("普通资讯");
  assert.equal(await content.locator(".reader-token").count(),0);
  await page.reload();
  await chooseArticle("同文英文精读");
  await content.locator(".reader-token.saved").filter({hasText:"number"}).waitFor();
  assert.equal((await api("/reading/catalog")).plans.find(p=>p.id===all.id).readerMode,"plain");
  assert.equal((await api("/reading/catalog")).plans.find(p=>p.id===studySource.id).readerMode,"study");

  const sample=await api("/reading/sample","POST");
  await get("/reading?article="+sample.id);
  const token=page.locator("#para-0-text button.reader-token").first();
  await token.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await dialog.getByText("查英汉释义",{exact:false}).waitFor();
  await page.keyboard.press("Escape");
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
}finally{await browser.close()}
console.log("375 像素普通阅读选段、同文跨源模式隔离、键盘存词和刷新后保留通过");

// pnpm build 后在 apps/api 下运行 node scripts/with-test-instance.mjs test-workbench.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright");
const base = process.argv[2];
assert.match(base, /^http:\/\/localhost:\d+\/api$/);
assert(!base.includes(":8100/"));
async function request(path, body) {
  const r = await fetch(base + path, body && { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body) });
  assert(r.ok, path);
  return r.json();
}
const browser = await chromium.launch({channel:process.env.CHROME_CHANNEL});
const page = await browser.newPage({serviceWorkers:"block"});
page.setDefaultTimeout(4000);
page.on("pageerror", e=>console.error(e.message));
page.on("response",r=>{if(r.status()>=400) console.error(r.status(),r.url())});
const press = key => page.keyboard.press(key);
async function tabTo(selector, reverse = false) {
  for (let i=0;i<45;i++) {
    if (await page.locator(selector + ":focus").count()) return;
    await press(reverse ? "Shift+Tab" : "Tab");
  }
  throw Error("Tab 无法到达 " + selector);
}
const go = path => page.goto(new URL(path,base).href);
const wait = s => page.waitForSelector(s);
const write = text => page.keyboard.insertText(text);
const closed = () => page.locator("[role=dialog]").waitFor({state:"hidden"});
try {
  const {localDay} = await import("@lifeos/shared");
  const task = await request("/tasks",{title:"准备每周复盘",dueDay:localDay(),priority:"high"});
  await request("/tasks",{title:"整理阅读笔记",dueDay:localDay()});
  await request("/habits",{name:"散步",cadence:"daily"});
  await request("/goals",{title:"精读",targetValue:10});
  await request("/reading/sample",{});
  await go("/");
  await wait(".today-tasks .cb");
  if(process.env.UI_CAPTURE) await page.screenshot({path:process.env.UI_CAPTURE});
  await tabTo('.today-tasks .cb[aria-label="准备每周复盘"]');
  await press("Space");
  await page.getByText("准备每周复盘").waitFor({state:"hidden"});
  assert((await request("/tasks")).find(t=>t.id===task.id).doneAt);
  await wait('.today-tasks .cb[aria-label="整理阅读笔记"]:focus');
  await tabTo(".tile");
  await press("Enter");
  await wait('.tile[aria-pressed=true]:focus');
  await tabTo('.input--num');
  await press("2");
  await Promise.all([page.waitForResponse(r=>r.url().endsWith("/bump")),press("Enter")]);
  assert.equal((await request("/goals"))[0].progressValue,2);
  console.log("今日完成、习惯打卡和 KR 推进通过");
  await go("/calendar?date=2027-01-05&view=week");
  await wait(".cw-hour");
  assert.equal(await page.locator('.cw-hour[tabindex="0"]').count(),1);
  await tabTo(".cw-hour");
  await press("ArrowRight");
  await press("ArrowDown");
  await wait('.cw-hour[aria-label="2027-01-06 10:00 新建"]:focus');
  await press("Enter");
  await wait('input[placeholder="要做什么？"]:focus');
  await write("每周回顾");
  await press("Enter");
  await closed();
  await wait(".cw-block");
  await tabTo(".cw-block");
  await press("Enter");
  await wait('input[placeholder="要做什么？"]:focus');
  const start = 'select[aria-label="开始时间"]';
  await tabTo(start);
  await press("ArrowDown");
  if (await page.locator(start).inputValue() === "600") {
    await press("ArrowDown");
    await press("Enter");
  }
  assert.equal(await page.locator(start).inputValue(),"615");
  await tabTo('input[placeholder="要做什么？"]',true);
  await press("Enter");
  await closed();
  const t=(await request("/tasks")).find(t=>t.title==="每周回顾");
  assert.deepEqual([t.dueDay,t.startMinute,t.endMinute],["2027-01-06",615,675]);
  console.log("周历方向键选时段、新建、改期通过");
  await go("/reading");
  await wait(".reader-token");
  await tabTo("#para-0 .reader-token");
  await press("ArrowRight");
  await wait("#para-0 .reader-token:nth-of-type(2):focus");
  await press("Enter");
  await wait("textarea:focus");
  await write("测试释义");
  await press("Control+Enter");
  await closed();
  await wait(".reader-token.saved:focus");
  await tabTo('#para-0 button[aria-label^="批注"]',true);
  await press("Enter");
  await wait("textarea:focus");
  await write("测试批注");
  await press("Control+Enter");
  await closed();
  await wait(".reader-note");
  await tabTo('[role=tab][aria-selected=true]',true);
  await press("End");
  await wait(".review-card");
  await tabTo('.review-card button:has-text("显示释义")');
  await press("Enter");
  await tabTo('.review-card button:has-text("记住了")');
  await press("Enter");
  await page.getByText("今日复习完成").waitFor();
  console.log("选词、释义、批注和复习通过");
  await tabTo(".topbar-theme", true);
  await press("Enter");
  await wait('[data-theme="light"]');
  for(const width of [375,1280]) {
    await page.setViewportSize({width,height:800});
    for(const [path, ready] of [["/",".today-tasks"],["/reading",".reader-token"],["/calendar?view=week",".cw-hour"],["/projects",".page-title"]]) {
      await go(path);
      await wait(ready);
      const overflow = await page.locator("#content").evaluate(el=>el.scrollWidth-el.clientWidth);
      assert(overflow<=1,path+" 溢出 "+overflow);
    }
  }
  console.log("375 和 1280 像素页面宽度检查通过");
} catch(e) {
  console.error(await page.evaluate(()=>document.activeElement?.outerHTML.slice(0,150)));
  throw e;
} finally {await browser.close()}

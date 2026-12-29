// pnpm build 后在 apps/api 下运行 node scripts/with-test-instance.mjs test-keyboard.mjs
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
const project = await request("/projects", {name:"键盘验收"});
const route = "/projects/" + project.id;
const cycle = await request(route + "/cycles", {name:"键盘迭代",startDay:"2026-12-26",endDay:"2027-01-01"});
const browser = await chromium.launch({channel:process.env.CHROME_CHANNEL});
const page = await browser.newPage({serviceWorkers:"block"});
page.setDefaultTimeout(4000);
page.on("pageerror", e=>console.error(e.message));
page.on("response",r=>{if(!r.ok()) console.error(r.status(),r.url())});
const press = key => page.keyboard.press(key);
async function tabTo(selector, reverse = false) {
  for (let i=0;i<45;i++) {
    if (await page.locator(selector + ":focus").count()) return;
    await press(reverse ? "Shift+Tab" : "Tab");
  }
  throw Error("Tab 无法到达 " + selector);
}
try {
  await page.goto(new URL(route, base).href);
  await page.waitForSelector(".cycle-label");
  await tabTo(".scope-desktop button:has(.cycle-label)");
  await press("Enter");
  await page.waitForSelector(".cycle-focus");
  await press("n");
  await page.waitForSelector('input[placeholder="要做什么？"]:focus');
  await page.keyboard.insertText("键盘验收任务");
  await page.keyboard.down("n");
  await page.keyboard.up("n");
  await page.keyboard.press("Backspace");
  let creates = 0;
  page.on("request",r=>{ if (r.method()==="POST" && r.url()===base+"/tasks") creates++; });
  await page.locator("input:focus").dispatchEvent("keydown", {key:"Enter",code:"Enter",isComposing:true});
  await page.locator("input:focus").dispatchEvent("keyup", {key:"Enter",code:"Enter"});
  assert.equal((await request(route)).tasks.length,0);
  assert.equal(creates,0);
  assert(await page.locator("input:focus").count());
  await press("Enter");
  await page.waitForSelector("[data-task-check]:focus");
  const {tasks} = await request(route);
  assert.equal(tasks.length,1);
  assert.equal(tasks[0].cycleId,cycle.id);
  assert.equal(tasks[0].title,"键盘验收任务");
  console.log("新建、输入法和迭代归属通过");
  const check = '[data-task-check="'+tasks[0].id+'"]';
  async function toggle(done) {
    await press("Space");
    await page.waitForSelector(check+'[aria-checked="'+done+'"]:focus');
    assert.equal(Boolean((await request(route)).tasks[0].doneAt), done);
  }
  await toggle(true);
  await toggle(false);
  const tab = '.project-tools [role=tab][aria-selected=true]';
  await tabTo(tab,true);
  const pos = await page.locator(".project-tools .seg-switch").boundingBox();
  for (const [key, label] of [["ArrowRight","看板"],["End","时间线"],["Home","列表"]]) {
    await press(key);
    await page.waitForSelector(tab+":focus");
    assert.equal(await page.locator(tab).innerText(),label);
    assert.deepEqual(await page.locator(".project-tools .seg-switch").boundingBox(),pos);
    await tabTo(check);
    await toggle(true);
    if (label === "看板") {
      const move = '.kb-card.is-done button[aria-label="移到上一列"]';
      await tabTo(move);
      const endpoint = "**/api/tasks/bulk-update";
      await page.route(endpoint, r => r.fulfill({status:503, json:{message:"模拟写入失败"}}), {times:1});
      await press("Enter");
      await page.getByText("模拟写入失败").waitFor();
      const persisted = (await request(route)).tasks[0];
      assert(persisted.doneAt);
      assert.equal(persisted.stage,tasks[0].stage);
      await press("Enter");
      await page.waitForSelector(check+'[aria-checked="false"]:focus');
      assert.equal((await request(route)).tasks[0].stage,"doing");
      console.log("跨列写入失败保留状态，重试成功");
    } else await toggle(false);
    await tabTo(tab,true);
    console.log(label+"切换、完成和撤销通过");
  }
  await press("n");
  await page.waitForSelector('input[placeholder="要做什么？"]:focus');
  await press("Escape");
  await page.waitForSelector('[role=dialog]',{state:"hidden"});
  assert.equal((await request(route)).tasks.length,1);
  await page.waitForSelector(tab+":focus");
  assert.equal(creates,1);
  console.log("Esc 取消和焦点返回通过");
  for (const [status, hint] of [[0,"无法连接服务"],[503,"服务器未能加载项目"],[404,"项目不存在"]]) {
    const detail = url => url.pathname === "/api"+route;
    await page.route(detail, r=>status ? r.fulfill({status,json:{}}) : r.abort());
    await page.reload();
    await page.getByText(hint).waitFor();
    await page.unroute(detail);
    if (status !== 404) {
      await tabTo(".panel button");
      await press("Enter");
      await page.waitForSelector(check);
    } else assert.equal(await page.getByRole("button",{name:"重试"}).count(),0);
  }
  console.log("断网、503、404 与键盘重试通过");
} catch(error) {
  console.error(await page.locator("body").innerText().then(s=>s.slice(-550)),(await request(route)).tasks.length);
  console.error(await page.evaluate(()=>document.activeElement?.outerHTML.slice(0,220)));
  throw error;
} finally {
  await browser.close();
}

// pnpm build 后在 apps/api 运行 node scripts/with-test-instance.mjs test-aux-flow.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright");
const base = process.argv[2];
assert.match(base ?? "", /^http:\/\/localhost:\d+\/api$/);
assert.notEqual(new URL(base).port, "8100");
const origin = new URL(base).origin;
const read = async path => {
  const r = await fetch(base + path);
  assert.ok(r.ok, path);
  return r.json();
};
assert.equal((await read("/contacts")).length,0,"仅在空白测试库运行");
const browser = await chromium.launch({channel:process.env.CHROME_CHANNEL});
const page = await browser.newPage({serviceWorkers:"block"});
page.setDefaultTimeout(3500);
await page.route("**/*", route=>new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
const errors = [];
page.on("pageerror",error => errors.push(error.message));
const press = key => page.keyboard.press(key);
const wait = selector => page.locator(selector).first().waitFor();
const tabTo = async selector => {
  await wait(selector);
  for(let n=0;n<80;n++) {
    if(await page.locator(selector + ":focus").count()) return;
    await press("Tab");
  }
  throw Error("Tab 无法到达 " + selector);
};
const enter = async selector => {
  await tabTo(selector);
  await press("Enter");
};
const write = async (selector,value) => {
  await tabTo(selector);
  await press(process.platform==="darwin"?"Meta+a":"Control+a");
  await page.keyboard.insertText(value);
};
const save = async () => {
  await enter(".work-footer .work-accept");
  await page.locator(".work-dialog").waitFor({state:"hidden"});
};
const textButton = title => 'button:has-text("'+title+'")';
const tests = {
  async contacts() {
    await page.waitForURL(origin + "/");
    await wait("main");
    assert.equal(await page.getByRole("link", { name: "联系人", exact: true }).count(), 0);
  },
  async leads() {
    await page.waitForURL(origin + "/");
    await wait("main");
    assert.equal(await page.getByRole("link", { name: "线索", exact: true }).count(), 0);
  },
  async health() {
    const response=page.waitForResponse(r=>r.request().method()==="PUT"&&r.url().includes("/api/health/"));
    await enter('button[aria-label="运动加 5 分钟"]');
    assert((await response).ok());
    assert.equal((await read("/health?days=120"))[0].exerciseMinutes,5);
  },
  async monitors() {
    await enter(textButton("新建监控"));
    await write(".work-dialog input#name","手动记录");
    await save();
    await enter(textButton("记录价格"));
    await write('.work-popover input[placeholder^="新价格"]',"123");
    await press("Enter");
    await page.getByText(/最近数据/).first().waitFor();
    const [{id}]=await read("/monitors");
    const history="/monitors/"+id+"/history?days=30";
    assert.equal((await read(history)).stats.current,123);
    await press("Escape");
    await enter('button[aria-label="更多操作"]');
    await wait('.work-menu [role=menuitem]:focus');
    await press("End");
    await wait('.work-menu [role=menuitem]:has-text("删除"):focus');
    await press("Enter");
    await wait('.work-confirm [data-cancel]:focus');
    await press("Escape");
    await page.locator(".work-confirm").waitFor({state:"hidden"});
    assert.equal((await read(history)).stats.current,123);
  },
  async ledger() {
    await enter(textButton("记一笔"));
    await write(".work-dialog input#amount","15");
    await write(".work-dialog input#category","餐饮");
    await wait("[role=option][data-active=true]");
    await press("ArrowDown");
    await press("Enter");
    await save();
    await page.locator(".field-v").filter({hasText:/^¥15$/}).waitFor();
    await tabTo(".filter-bar input[role=combobox]");
    await press("ArrowDown");
    await wait("[role=option][data-active=true]");
    await press("Enter");
    await page.waitForFunction(()=>document.querySelector(".filter-bar input[role=combobox]")?.value==="未挂项目");
    await enter('button[aria-label="编辑"]');
    await write(".work-dialog input#amount","16");
    await save();
    assert.equal((await read("/ledger"))[0].cents,1600);
    await page.locator(".field-v").filter({hasText:/^¥16$/}).waitFor();
  },
  async renewals() {
    await enter(textButton("新增到期项"));
    await write(".work-dialog input#name","合同复核");
    await write(".work-dialog input#dueDay","2028-06-30");
    await save();
    await enter('button[aria-label="编辑"]');
    await write(".work-dialog input#dueDay","2028-07-01");
    await save();
    assert.equal((await read("/renewals"))[0].dueDay,"2028-07-01");
  },
  async backup() {
    const writes=[];
    page.on("request",r=>{if(r.method()!=="GET") writes.push(r.url());});
    const replace = textButton("从文件恢复（替换）");
    await enter(replace);
    await wait(".work-confirm");
    await press("Escape");
    await page.locator(".work-confirm").waitFor({state:"hidden"});
    await wait(replace+":focus");
    assert.deepEqual(writes,[]);
  },
};
try {
  for(const [name,run] of Object.entries(tests)) {
    try {
      await page.goto(origin+"/"+name);
      await run();
      console.log(name + " 键盘通过");
    } catch(e) {
      errors.push(name + " " + e.message.slice(0,220));
      console.error(name,await page.locator(".field-error,[data-sonner-toast]").allTextContents(),await page.evaluate(()=>document.activeElement?.outerHTML.slice(0,110)));
    }
  }
  const retiredName = "兼容测试历史联系人和线索";
  for (const path of ["/contacts", "/leads"]) {
    const response = await fetch(base + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(path === "/contacts" ? { name: retiredName, contactFreqDays: 1 } : { name: retiredName }),
    });
    assert.ok(response.ok, path);
  }
  const query = "/search?q=" + encodeURIComponent(retiredName);
  assert.deepEqual((await read(query)).groups.map(group => group.type).sort(), ["contacts", "leads"]);
  assert.equal((await read(query + "&scope=workbench")).total, 0);
  assert.equal((await read("/overview/today")).contacts.overdue.length, 1);
  assert.deepEqual((await read("/overview/today?includeContacts=0")).contacts, { birthdays: [], overdue: [] });
  const { data } = await read("/backup/export");
  assert.equal(data.contacts[0].name, retiredName);
  assert.equal(data.leads[0].name, retiredName);
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }

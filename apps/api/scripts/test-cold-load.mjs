import assert from "node:assert/strict";
import { createRequire } from "node:module";

const base = process.argv[2];
assert.match(base, /^http:\/\/localhost:\d+\/api$/);
assert.notEqual(new URL(base).port, "8100");
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright");
const fixture = await fetch(base + "/projects", {
  method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify({name:"首屏测速项目"}),
});
assert(fixture.ok);
const project = (await fixture.json()).id;
const routes = [
  ["/", "/overview/today"], ["/?habits=1", "/habits"], ["/inbox", "/notes"], ["/tasks", "/tasks"],
  ["/calendar", "/tasks/calendar"], ["/projects", "/projects"], ["/projects/" + project, "/projects/" + project],
  ["/projects/" + project + "/wiki", "/workbench/wiki/" + project],
  ["/goals", "/goals"], ["/areas", "/workbench/areas"], ["/notes", "/notes"], ["/reading", "/reading/catalog"],
  ["/reports", "/reports"], ["/ledger", "/ledger/summary"], ["/diary", "/diary"], ["/health", "/health"],
  ["/monitors", "/monitors"], ["/renewals", "/renewals"], ["/backup", "/backup/setting"],
];
const browser = await chromium.launch({channel:process.env.CHROME_CHANNEL});
const summarize = values => {
  const sorted = values.toSorted((a, b) => a - b);
  return [Math.round((sorted[4] + sorted[5]) / 2), Math.round(sorted.at(-1))];
};
try {
  for (const [path, apiPath] of routes) {
    const values = [];
    for (let i = 0; i < 10; i++) {
      const context = await browser.newContext({serviceWorkers:"block",viewport:{width:1280,height:840}});
      try {
        const page = await context.newPage();
        await page.route("**/*", route => new URL(route.request().url()).origin === new URL(base).origin
          ? route.continue() : route.abort());
        const result = page.waitForResponse(r => r.ok() && new URL(r.url()).pathname === "/api" + apiPath);
        await page.goto(new URL(path,base).href, {waitUntil:"domcontentloaded"});
        const response = await result;
        await response.finished();
        await page.locator("main h1, main .panel-title").first().waitFor();
        const ready = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now()))));
        values.push([ready, response.request().timing().responseEnd]);
      } finally { await context.close(); }
    }
    const [median, max] = summarize(values.map(v=>v[0]));
    const [requestMedian, requestMax] = summarize(values.map(v=>v[1]));
    console.log(JSON.stringify({path,samples:10,median,max,requestMedian,requestMax}));
  }
  const page = await browser.newPage({serviceWorkers:"block"});
  try {
    await page.addInitScript(() => {
      const timeout = AbortSignal.timeout;
      AbortSignal.timeout = () => timeout(250);
    });
    let failed = true;
    await page.route("**/api/workbench/areas", async route => {
      if (failed) {
        await new Promise(resolve=>setTimeout(resolve,700));
        await route.abort().catch(()=>undefined);
      } else await route.continue();
    });
    await page.goto(new URL("/areas",base).href);
    const retry = page.getByRole("alert").getByRole("button",{name:"重试"});
    await retry.waitFor();
    failed = false;
    await retry.click();
    await retry.waitFor({state:"hidden"});
    console.log("领域请求超时后显示重试，恢复后重新加载成功");
  } finally { await page.close(); }
} finally { await browser.close(); }

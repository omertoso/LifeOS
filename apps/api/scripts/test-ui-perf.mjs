import { createRequire } from "node:module";
import assert from "node:assert/strict";
const base = process.argv[2];
assert.match(base, /^http:\/\/localhost:\d+\/api$/);
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright");
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
try {
  const values = [];
  for (let i = 0; i < 15; i++) {
    const page = await browser.newPage({ serviceWorkers: "block" });
    page.setDefaultTimeout(5000);
    await page.goto(new URL("/", base).href);
    const time = () => page.evaluate(() => performance.now());
    await page.locator(".panel-title").first().waitFor();
    const home = await time();
    await page.keyboard.press("Control+k");
    await page.locator("[role=dialog] input").first().waitFor();
    const search = await time();
    await page.keyboard.press("Escape");
    await page.locator("[role=dialog]").first().waitFor({ state: "hidden" });
    const t = await time();
    await page.getByRole('button',{name:'项目工作台',exact:true}).click()
    await page.getByRole('button',{name:'项目',exact:true}).click()
    await page.getByText("新建项目", { exact: false }).first().waitFor();
    values.push([home, search - home, (await time()) - t]);
    await page.close();
  }
  console.log(
    "median(ms)",
    values[0].map((_, j) => values.map((v) => v[j]).sort((a, b) => a - b)[7]),
  );
} finally {
  await browser.close();
}

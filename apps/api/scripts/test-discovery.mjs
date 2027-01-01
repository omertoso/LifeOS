import assert from "node:assert/strict";
import { DiscoveryController, trending } from "../dist/modules/reading/discovery.controller.js";

const rows = trending(`<article><h2>example / demo</h2><p>Fast &amp; small</p>
  <span itemprop="programmingLanguage">TypeScript</span>1,234 stars this week</article>
  <article><h2>not a repository</h2></article>`);
assert.deepEqual(rows, [{
  title: "example/demo", url: "https://github.com/example/demo",
  summary: "Fast & small", tag: "TypeScript", score: "+1,234 ★",
}]);

let requests = 0;
const original = globalThis.fetch;
try {
  globalThis.fetch = async () => { requests++; throw new Error("offline"); };
  const api = new DiscoveryController();
  for (const year of ["2026", "2027"]) {
    const result = await api.days(year);
    assert.equal(result.bundled, true);
    assert.ok(result.items.some(d => d.name === "春节" && d.isOffDay));
    assert.ok(result.items.some(d => !d.isOffDay));
    assert.deepEqual(await api.days(year), result);
  }
  assert.equal(requests, 2);
  assert.throws(() => api.days("invalid"));
  assert.throws(() => api.feed("unlisted"));
  console.log("GitHub 榜单解析、离线日历、调休与请求合并通过");
} finally {
  globalThis.fetch = original;
}

const { sampleBuiltin } = await import("../dist/modules/monitors/builtin-sources.js");
try {
  const date = new Date().toISOString().slice(0, 10);
  globalThis.fetch = async url => String(url).includes("api.coingecko.com")
    ? new Response(null, { status: 429 })
    : Response.json({ date, usd: { btc: 0.00002 } });
  assert.deepEqual(await sampleBuiltin("btc-usd"), { value: 1 / 0.00002, credit: "Currency API · BTC-USD · " + date });
  await assert.rejects(sampleBuiltin("eth-usd"), /没有可用/);
  globalThis.fetch = async () => Response.json({ date: "2020-01-01", usd: { btc: 1 } });
  await assert.rejects(sampleBuiltin("btc-usd"), /已经过期/);
  console.log("报价故障切换、来源与币种校验通过");
} finally {
  globalThis.fetch = original;
}

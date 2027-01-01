// 仅由临时实例加载，保留本机 HTTP 通信并拒绝未定义的外部请求。
const original = globalThis.fetch;
const https = require("node:https");
const { EventEmitter } = require("node:events");
const { Readable } = require("node:stream");
const attempts = new Map();
const mockHosts = new Set(["renewal-first.example", "renewal-second.example", "renewal-third.example"]);
const articleFeed = first => "<rss><channel><title>示例订阅</title>"+
  Array.from({length:10},(_,i)=>`<item><title>${i===0?"只有标题的条目":"测试文章 "+i}</title><link>https://articles.example/item/${i}</link>${
    i===0?"":`<description>Cabinet number ${i}. Different reading context.</description>`
  }</item>`).slice(0,first).join("")+"</channel></rss>";
https.get = (url, _options, callback) => {
  const req = new EventEmitter();
  const host=new URL(url).hostname;
  function answer(){
    const fixtures={"rss-all.example":articleFeed(10),"rss-daily.example":articleFeed(1),
      "rss-empty.example":"<rss><channel><title>空订阅</title></channel></rss>",
      "rss-invalid.example":"<html><title>ordinary page</title></html>"};
    if(!fixtures[host]){req.emit("error",Error("模拟网络或超时错误"));return}
    const res=Readable.from([Buffer.from(fixtures[host])]);
    res.statusCode=200;
    res.headers={};
    callback(res);
  }
  if(host==="rss-slow.example")setTimeout(answer,1500);else queueMicrotask(answer);
  return req;
};
https.request = (url, _options, callback) => {
  const req = new EventEmitter();
  req.end = data => queueMicrotask(() => {
    if (!mockHosts.has(url.hostname)) {
      req.emit("error", Error("未设置 HTTPS 投递模拟"));
      return;
    }
    const body = JSON.parse(data);
    const key = url.hostname+"/"+body.key;
    const count = (attempts.get(key)??0)+1;
    attempts.set(key,count);
    const isTest = body.event==="renewal.test";
    const invalidDemo = isTest && (body.name!=="示例事项"||body.id!==0||"note" in body);
    const invalidReal = !isTest && ("note" in body || (body.daysRemaining<0&&!body.delayed));
    const refuse = invalidDemo||invalidReal||url.pathname==="/reject"||
      (!isTest&&url.hostname==="renewal-third.example")||
      (!isTest&&body.name==="业务拒收后重试"&&url.hostname==="renewal-first.example"&&count===1);
    const res = Readable.from([Buffer.from(JSON.stringify({code:refuse?1:0}))]);
    res.statusCode=200;
    callback(res);
  });
  return req;
};
globalThis.fetch = async (resource, options) => {
  const url = new URL(resource.url ?? resource);
  if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return original(resource, options);
  switch (url.hostname) {
    case "api.frankfurter.dev": {
      const base = url.searchParams.get("base");
      const rates = { USD: 6.6806, EUR: 7.5, JPY: 0.045, HKD: 0.91, GBP: 8.8 };
      return Response.json({ amount: 1, base, rates: { CNY: rates[base] } });
    }
    case "api.coingecko.com":
      return Response.json({ bitcoin: { usd: 65000 }, ethereum: { usd: 2450 }, solana: { usd: 146 } });
    case "api.frankfurter.app":
      return Response.json({ amount: 1, base: "USD", rates: { CNY: 6.6806 } });
    case "www.sge.com.cn":
      return Response.json({
        heyue: "Au99.99",
        delaystr: "2026年12月14日 02:29:54",
        times: ["20:00", "02:28", "02:29", "15:30"],
        data: [800, 797, 1, 787.99],
      });
    case "raw.githubusercontent.com":
      return Response.json({ date: "2026-12-10", per_tier: { 4: 37.25 } });
    default:
      throw Error("未设置外部服务模拟 " + url.hostname);
  }
};

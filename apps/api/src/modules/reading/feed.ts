import { lookup } from "node:dns";
import { get } from "node:https";
import { createHash } from "node:crypto";
import { DomUtils, parseDocument, Parser } from "htmlparser2";
import ipaddr from "ipaddr.js";

export function feedUrl(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.hostname.startsWith("[")
    || (ipaddr.isValid(url.hostname) && ipaddr.parse(url.hostname).range() !== "unicast")) {
    throw new Error("请使用公网 HTTPS 订阅地址");
  }
  return url;
}

// 每次连接（包括重定向）都在实际的套接字查找阶段检查地址，避免先检查后再次解析。
export function download(url: URL, signal = AbortSignal.timeout(12_000), hops = 0): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = get(feedUrl(url.href), {
      family: 4, agent: false, signal,
      headers: { Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml", "User-Agent": "LifeOS-Reader/1.0" },
      lookup(host, _, callback) {
        lookup(host, 4, (err, address) => {
          // 部分 TUN 代理将公网域名映射至 198.18.0.0/15。只在本机显式启用，仍校验原域名 TLS 证书。
          const fake = process.env.LIFEOS_READING_FAKE_IP === "1" && /^198\.1[89]\./.test(address);
          if (err || (!fake && ipaddr.parse(address).range() !== "unicast")) {
            callback(err ?? new Error("非公网地址"), "", 4);
          } else callback(null, address, 4);
        });
      },
    }, (res) => {
      res.on("error", reject);
      const code = res.statusCode ?? 0;
      if (code >= 300 && code < 400 && res.headers.location && hops < 3) {
        res.destroy();
        try { resolve(download(feedUrl(new URL(res.headers.location, url).href), signal, hops + 1)); }
        catch (error) { reject(error); }
        return;
      }
      if (code !== 200) {
        res.destroy();
        reject(new Error("订阅源返回 HTTP " + code));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (part: Buffer) => {
        size += part.length;
        if (size > 3 * 1024 * 1024) res.destroy(new Error("订阅内容超过 3 MB"));
        else chunks.push(part);
      });
      res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
    req.on("error", reject);
  });
}

function plain(html: string) {
  const chunks: string[] = [];
  let hidden = 0;
  new Parser({
    onopentag(tag) {
      if (["script", "style", "noscript"].includes(tag)) hidden++;
      if (tag === "br") chunks.push("\n");
    },
    onclosetag(tag) {
      if (["script", "style", "noscript"].includes(tag)) hidden--;
      if (/^(p|li|div|section|h[1-6])$/.test(tag)) chunks.push("\n");
    },
    ontext(text) { if (!hidden) chunks.push(text); },
  }).end(html);
  return chunks.join("").split(/\r?\n/).map(s => s.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}

export function parseArticles(xml: string, base: URL) {
  const doc = parseDocument(xml, { xmlMode: true, lowerCaseTags: true });
  const supported = doc.children.some(el => el.type === "tag" && "name" in el &&
    ["rss","feed","rdf:rdf"].includes(el.name));
  if (!supported) throw new Error("不是 RSS 或 Atom 格式");
  const entries = DomUtils.findAll(el => el.name === "item" || el.name === "entry", doc.children).slice(0, 100);
  const source = plain(DomUtils.getText(DomUtils.getElementsByTagName("title", doc.children, true, 1))).slice(0, 120) || base.hostname;
  return entries.flatMap(item => {
    const field = (tag: string) => DomUtils.textContent(DomUtils.getElementsByTagName(tag, item.children, false, 1)).trim();
    const title = plain(field("title")).slice(0, 300);
    const body = plain(field("content:encoded") || field("content") || field("description") || field("summary")).slice(0, 50_000);
    if (!title) return [];
    const href = DomUtils.getElementsByTagName("link", item.children, false)
      .find(link => !link.attribs.rel || link.attribs.rel === "alternate")?.attribs.href || field("link");
    let url: string | null = null;
    if (href && URL.canParse(href, base.href)) {
      const link = new URL(href, base);
      if (["https:", "http:"].includes(link.protocol) && !link.username && !link.password) {
        url = link.href;
      }
    }
    if(!body&&!url)return [];
    const key = url || [base.hostname, field("guid") || field("id") || title].join("/");
    const sourceKey = createHash("sha256").update(key).digest("hex");
    return [{ title, source, body, url, sourceKey, published: Date.parse(field("pubdate") || field("published") || field("updated")) || 0 }];
  }).sort((a, b) => b.published - a.published);
}

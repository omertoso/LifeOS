// https://github.com/NateScarlet/holiday-cn (MIT, see holiday-cn.LICENSE)
import calendarData from "./holiday-cn.json";
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  ServiceUnavailableException,
} from "@nestjs/common";
import { DomUtils, parseDocument } from "htmlparser2";
import { localDay } from "@lifeos/shared";
import { createHash } from "node:crypto";
import { z } from "zod";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";

const sources = {
  daily: "https://github.com/trending?since=daily",
  weekly: "https://github.com/trending?since=weekly",
  monthly: "https://github.com/trending?since=monthly",
  hn: "https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=30",
  show: "https://hn.algolia.com/api/v1/search_by_date?tags=show_hn&hitsPerPage=30",
  dev: "https://dev.to/api/articles?top=1&per_page=15",
};
type Key = keyof typeof sources;
type Entry = { title: string; url: string; summary: string; tag: string; score: string; discussion?: string };
const save = z.object({
  url: z
    .string()
    .url()
    .max(2048)
    .regex(/^https?:\/\//i),
  title: z.string().trim().min(1).max(500),
  summary: z.string().max(3000),
  tag: z.string().max(100),
});
const holiday = z.object({
  days: z.array(z.object({ date: z.string().date(), name: z.string(), isOffDay: z.boolean() })).min(1),
});
const stories = z.object({
  hits: z.array(
    z.object({
      objectID: z.string(),
      title: z.string().nullish(),
      url: z.string().nullish(),
      points: z.number().nullish(),
      num_comments: z.number().nullish(),
    }),
  ),
});
const articles = z.array(
  z.object({
    title: z.string(),
    url: z.string(),
    description: z.string().nullish(),
    positive_reactions_count: z.number(),
    tag_list: z.array(z.string()),
  }),
);

export function trending(html: string): Entry[] {
  const rows = DomUtils.getElementsByTagName("article", parseDocument(html).children);
  return rows.flatMap((row) => {
    const text = (name: string) =>
      DomUtils.textContent(DomUtils.getElementsByTagName(name, row)[0]?.children ?? [])
        .replace(/\s+/g, " ")
        .trim();
    const title = text("h2").replace(/\s/g, "");
    if (!/^[\w.-]+\/[\w.-]+$/.test(title)) return [];
    const lang = DomUtils.findOne((e) => e.attribs.itemprop === "programmingLanguage", row.children);
    const count = DomUtils.textContent(row).match(/([\d,]+)\s+stars?\s+(?:today|this week|this month)/i)?.[1];
    return [
      {
        title,
        url: "https://github.com/" + title,
        summary: text("p"),
        tag: lang ? DomUtils.textContent(lang) : "GitHub",
        score: count ? "+" + count + " ★" : "",
      },
    ];
  });
}

async function load(url: string) {
  const result = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(12000),
    headers: { "User-Agent": "LifeOS-Reader/1.0" },
  });
  if (!result.ok) throw new Error("source unavailable");
  return result.text();
}
async function entries(key: Key) {
  const raw = await load(sources[key]);
  if (key === "dev")
    return articles.parse(JSON.parse(raw)).map((a) => ({
      title: a.title,
      url: a.url,
      summary: a.description ?? "",
      tag: "DEV · " + a.tag_list.slice(0, 2).join(" / "),
      score: a.positive_reactions_count + " 喜欢",
    }));
  if (key === "hn" || key === "show")
    return stories.parse(JSON.parse(raw)).hits.flatMap((a) => {
      const discussion = "https://news.ycombinator.com/item?id=" + encodeURIComponent(a.objectID);
      return a.title
        ? [
            {
              title: a.title,
              url: a.url || discussion,
              tag: key === "hn" ? "Hacker News" : "Show HN",
              summary: "",
              score: (a.points ?? 0) + " 分 · " + (a.num_comments ?? 0) + " 评论",
              discussion,
            },
          ]
        : [];
    });
  return trending(raw).slice(0, key === "daily" ? 10 : key === "weekly" ? 20 : 30);
}

// Only allow fixed providers. Coalesce concurrent requests and retain the last successful response on failure.
class Cache<T> {
  private saved = new Map<string, { items: T; at: number }>();
  private pending = new Map<string, Promise<{ items: T; at: number; stale: boolean }>>();
  read(key: string, ttl: number, refresh: boolean, fn: () => Promise<T>) {
    const last = this.saved.get(key);
    if (last && Date.now() - last.at < (refresh ? 60000 : ttl)) return Promise.resolve({ ...last, stale: false });
    const running = this.pending.get(key);
    if (running) return running;
    const next = fn()
      .then((items) => {
        const data = { items, at: Date.now() };
        this.saved.set(key, data);
        return { ...data, stale: false };
      })
      .catch(() => {
        if (last) return { ...last, stale: true };
        throw new ServiceUnavailableException("暂时无法读取该来源，请稍后重试");
      })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, next);
    return next;
  }
}

@Controller("discovery")
export class DiscoveryController {
  constructor(private readonly db: PrismaService) {}
  private feeds = new Cache<Entry[]>();
  private holidays = new Cache<z.infer<typeof holiday>["days"]>();
  private calendars = new Map(Object.entries(calendarData).map(([year, value]) => [
    year, { items: holiday.parse(value).days, at: 0, stale: false, bundled: true },
  ]));
  private retryAt = new Map<string, number>();

  @Get("holidays/:year")
  days(@Param("year") year: string) {
    if (!/^20\d\d$/.test(year)) throw new BadRequestException("年份无效");
    const local = this.calendars.get(year);
    if (local && Date.now() < (this.retryAt.get(year) ?? 0)) return local;
    const request = this.holidays.read(year, 86400000, false, async () => {
      const raw = await load("https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/" + year + ".json");
      const items = holiday.parse(JSON.parse(raw)).days.sort((a, b) => a.date.localeCompare(b.date));
      if (items.some(item => !item.date.startsWith(year + "-"))) throw new Error("年份不符");
      return items;
    });
    if (!local) return request;
    // Render the bundled calendar immediately, even on NAS networks with a slow upstream.
    this.retryAt.set(year, Date.now() + 3600000);
    void request.then(data => {
      this.calendars.set(year, { ...data, bundled: false });
      if (!data.stale) this.retryAt.set(year, data.at + 86400000);
    }).catch(() => { /* keep the local calendar until the next retry */ });
    return local;
  }

  @Get("feed/:source")
  feed(@Param("source") key: Key, @Query("refresh") refresh: string) {
    if (!Object.hasOwn(sources, key)) throw new BadRequestException("未知订阅源");
    return this.feeds.read(key, 3600000, refresh === "1", async () => {
      const unique = new Map<string, Entry>();
      for (const item of await entries(key)) {
        if (/^https?:\/\//i.test(item.url) && !unique.has(item.url)) unique.set(item.url, item);
      }
      if (!unique.size) throw new Error("empty feed");
      return [...unique.values()];
    });
  }

  @Post("save")
  keep(@Body(new ZodPipe(save)) input: z.infer<typeof save>) {
    const sourceKey = createHash("sha256").update(input.url).digest("hex");
    return this.db.readingArticle.upsert({
      where: { sourceKey },
      update: {},
      create: {
        sourceKey,
        url: input.url,
        title: input.title,
        source: input.url.startsWith("https://github.com/") ? "GitHub Trending" : input.tag,
        day: localDay(),
        body: input.summary,
      },
      select: { id: true },
    });
  }
}

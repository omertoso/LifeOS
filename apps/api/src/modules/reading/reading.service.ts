import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import { Interval, Timeout } from "@nestjs/schedule";
import { localDay } from "@lifeos/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { download, feedUrl, parseArticles } from "./feed";

@Injectable()
export class ReadingService {
  private readonly logger = new Logger(ReadingService.name);
  private active?: Promise<void>;

  constructor(private readonly db: PrismaService) {}

  @Timeout(3000)
  start() { return this.tick(); }

  @Interval(60_000)
  async tick() {
    try { await this.deliver(false); }
    catch (error) { this.logger.warn(error instanceof Error ? error.message : "投递失败"); }
  }

  deliver(manual: boolean) {
    return this.active ??= this.run(manual).finally(() => { this.active = undefined; });
  }

  private async run(manual: boolean) {
    const plan = await this.db.readingPlan.findUnique({ where: { id: 1 } });
    if (!plan) {
      if (manual) throw new BadRequestException("请先配置订阅");
      return;
    }
    const now = new Date();
    const day = localDay(now);
    if (!manual && (!plan.enabled || now.getHours() < plan.hour ||
      (plan.lastAttempt && localDay(plan.lastAttempt) === day && now.getTime() - plan.lastAttempt.getTime() < 3600_000))) return;
    if (await this.db.readingArticle.findUnique({ where: { day }, select: { id: true } })) return;

    const where = { id: 1, updatedAt: plan.updatedAt };
    try {
      const url = feedUrl(plan.url);
      const candidates = parseArticles(await download(url), url);
      const seen = await this.db.readingArticle.findMany({
        where: { sourceKey: { in: candidates.map(item => item.sourceKey) } }, select: { sourceKey: true },
      });
      const next = candidates.find(item => !seen.some(row => row.sourceKey === item.sourceKey));
      if (!next) throw new BadRequestException(candidates.length ? "暂无未读的新文章，稍后会再试" : "没有可读的英文内容，请检查 RSS 或 Atom 地址");
      const { published, ...article } = next;
      await this.db.$transaction(async tx => {
        const result = await tx.readingPlan.updateMany({ where, data: { lastAttempt: now, lastError: null } });
        if (result.count) await tx.readingArticle.create({ data: { ...article, day } });
      });
    } catch (e) {
      const message = e instanceof BadRequestException ? e.message : "订阅读取失败，请检查地址、网络或订阅源大小";
      await this.db.readingPlan.updateMany({ where, data: { lastAttempt: now, lastError: message } });
      throw new BadRequestException(message);
    }
  }
}

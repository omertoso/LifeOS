import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseIntPipe, Patch, Post, Put } from "@nestjs/common";
import { localDay } from "@lifeos/shared";
import { z } from "zod";
import { ZodPipe } from "../../common/zod.pipe";
import { PrismaService } from "../../prisma/prisma.service";
import { feedUrl } from "./feed";
import { ReadingService } from "./reading.service";

const Plan = z.object({
  url: z.string().trim().max(2000).refine(value => {
    try { feedUrl(value); return true; } catch { return false; }
  }, "请填写公网 HTTPS 订阅地址"),
  hour: z.number().int().min(0).max(23), enabled: z.boolean(),
});
const Index = z.number().int().nonnegative();
const Note = z.string().trim().max(1000);
const Progress = z.object({ read: z.boolean().optional(), bookmark: Index.optional() });
const Highlight = z.object({ paragraph: Index, note: Note });
const Word = z.object({
  word: z.string().trim().toLowerCase().max(100).regex(/^[a-z]+(?:['’-][a-z]+)*$/),
  context: z.string().max(1000), note: Note,
});
const Review = z.object({ remembered: z.boolean() });
const intervals = [0, 1, 3, 7, 14, 30];

@Controller("reading")
export class ReadingController {
  constructor(private readonly db: PrismaService, private readonly service: ReadingService) {}

  @Get()
  async list() {
    const today = localDay();
    const [plan, articles, words] = await Promise.all([
      this.db.readingPlan.findUnique({ where: { id: 1 } }),
      this.db.readingArticle.findMany({ orderBy: { day: "desc" }, select: { id: true, day: true, title: true, source: true, readAt: true } }),
      this.db.readingWord.findMany({ orderBy: [{ nextReview: "asc" }, { id: "asc" }] }),
    ]);
    return { today, plan, articles, words };
  }

  @Get("today")
  async today() {
    const day = localDay();
    const [article, due, plan] = await Promise.all([
      this.db.readingArticle.findUnique({ where: { day }, select: { title: true, readAt: true } }),
      this.db.readingWord.count({ where: { nextReview: { lte: day } } }),
      this.db.readingPlan.findUnique({ where: { id: 1 }, select: { enabled: true, hour: true, lastError: true } }),
    ]);
    return { article, due, plan };
  }

  @Put("plan")
  save(@Body(new ZodPipe(Plan)) dto: z.infer<typeof Plan>) {
    return this.db.readingPlan.upsert({ where: { id: 1 }, create: { ...dto, id: 1 }, update: { ...dto, lastAttempt: null, lastError: null } });
  }

  @Post("sync")
  async sync() {
    await this.service.deliver(true);
    return { ok: true };
  }

  @Post("sample")
  sample() {
    const sourceKey = "sample";
    return this.db.readingArticle.upsert({
      where: { sourceKey }, update: {},
      create: {
        sourceKey, source: "LifeOS · 试读", title: "The Library at the Last Stop",
        body: [
          "At the last stop on the number six bus, a tiny library opens every morning at seven. There is no librarian. A retired driver named June simply unlocks a wooden cabinet and leaves a pencil on the shelf.",
          "Each book contains a small envelope. When readers return a book, they can slip a question inside. A stranger who borrows it next may leave an answer.",
          "One rainy Tuesday, June found a familiar question in a book about birds. “How do you know when it is time to leave?” Underneath, in careful handwriting, someone had written, “When you start looking at the sky more often than the ground.”",
          "June folded the paper and put it back. That afternoon she bought a ticket to the coast. For the first time in thirty years, she sat by the window instead of behind the wheel.",
        ].join("\n"),
      },
    });
  }

  @Get("articles/:id")
  async article(@Param("id", ParseIntPipe) id: number) {
    const article = await this.db.readingArticle.findUnique({ where: { id }, include: { highlights: true } });
    if (!article) throw new NotFoundException("文章不存在");
    return article;
  }

  @Patch("articles/:id")
  async progress(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(Progress)) dto: z.infer<typeof Progress>) {
    const article = await this.article(id);
    if (dto.bookmark != null && dto.bookmark >= article.body.split("\n").length) throw new BadRequestException("段落不存在");
    return this.db.readingArticle.update({ where: { id }, data: {
      bookmark: dto.bookmark, readAt: dto.read === undefined ? undefined : dto.read ? new Date() : null,
    }, select: { id: true } });
  }

  @Put("articles/:id/highlight")
  async highlight(@Param("id", ParseIntPipe) articleId: number, @Body(new ZodPipe(Highlight)) dto: z.infer<typeof Highlight>) {
    if (dto.paragraph >= (await this.article(articleId)).body.split("\n").length) throw new BadRequestException("段落不存在");
    return this.db.readingHighlight.upsert({
      where: { articleId_paragraph: { articleId, paragraph: dto.paragraph } },
      create: { articleId, ...dto }, update: { note: dto.note },
    });
  }

  @Delete("highlights/:id")
  removeHighlight(@Param("id", ParseIntPipe) id: number) {
    return this.db.readingHighlight.deleteMany({ where: { id } });
  }

  @Put("words")
  word(@Body(new ZodPipe(Word)) dto: z.infer<typeof Word>) {
    return this.db.readingWord.upsert({
      where: { word: dto.word }, create: { ...dto, nextReview: localDay() }, update: dto,
    });
  }

  @Delete("words/:id")
  removeWord(@Param("id", ParseIntPipe) id: number) {
    return this.db.readingWord.deleteMany({ where: { id } });
  }

  @Post("words/:id/review")
  async review(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(Review)) dto: z.infer<typeof Review>) {
    const word = await this.db.readingWord.findUnique({ where: { id } });
    if (!word) throw new NotFoundException("生词不存在");
    const date = new Date();
    const level = dto.remembered ? Math.min(word.level + 1, intervals.length - 1) : 0;
    date.setDate(date.getDate() + intervals[level]!);
    return this.db.readingWord.update({ where: { id }, data: { level, nextReview: localDay(date) } });
  }
}

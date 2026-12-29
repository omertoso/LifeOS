import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseIntPipe, Patch, Post, Put, Query } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { localDay } from "@lifeos/shared";
import { z } from "zod";
import { ZodPipe } from "../../common/zod.pipe";
import { PrismaService } from "../../prisma/prisma.service";
import { feedUrl } from "./feed";
import { ReadingService } from "./reading.service";

const Plan = z.object({
  label: z.string().trim().min(1).max(60).default("英语积累"),
  url: z.string().trim().max(2000).refine(value => {
    try { feedUrl(value); return true; } catch { return false; }
  }, "请填写公网 HTTPS 订阅地址"),
  hour: z.number().int().min(0).max(23), enabled: z.boolean(),
  mode:z.enum(["daily","all"]).optional(),
  readerMode:z.enum(["plain","study"]).optional(),
});
const Index = z.number().int().nonnegative();
const Note = z.string().trim().max(1000);
const Progress = z.object({ read: z.boolean().optional(), bookmark: Index.optional() });
const Highlight = z.object({ paragraph: Index, note: Note,
  startOffset:Index.optional(),endOffset:Index.optional(),
}).refine(v=>(v.startOffset===undefined&&v.endOffset===undefined)||
  (v.startOffset!==undefined&&v.endOffset!==undefined&&v.endOffset>v.startOffset),"批注范围无效");
const Word = z.object({
  word: z.string().trim().toLowerCase().max(100).regex(/^[a-z]+(?:['’-][a-z]+)*$/),
  context: z.string().max(1000), note: Note,
  location:z.object({articleId:Index.positive(),paragraph:Index,offset:Index}).optional(),
});
const Review = z.object({ remembered: z.boolean() });
const intervals = [0, 1, 3, 7, 14, 30];
const summaries = {id:true,planId:true,day:true,title:true,source:true,readAt:true} as const;
const contexts = {orderBy:{id:"asc"},include:{article:{select:{id:true,title:true}}},take:30} as const;
const receivedOn = (day:string):Prisma.ReadingArticleWhereInput => ({OR:[{day},{receipts:{some:{receivedDay:day}}}]});
const readerWords = /[a-z]+(?:['’-][a-z]+)*/gi;
function pageIndex(value:string) {
  if(!/^[1-9]\d{0,6}$/.test(value))throw new BadRequestException("页码无效");
  return Number(value);
}
function pageBounds(page:number,total:number,pageSize:number){
  return {total,page:Math.min(page,Math.max(1,Math.ceil(total/pageSize))),pageSize};
}

@Controller("reading")
export class ReadingController {
  constructor(private readonly db: PrismaService, private readonly service: ReadingService) {}

  @Get()
  async list() {
    const today = localDay();
    const [plans, articles, words] = await Promise.all([
      this.db.readingPlan.findMany({orderBy:{id:"asc"}}),
      this.db.readingArticle.findMany({ orderBy: [{ day: "desc" }, {id:"desc"}], select: { id: true, planId:true, day: true, title: true, source: true, readAt: true } }),
      this.db.readingWord.findMany({ orderBy: [{ nextReview: "asc" }, { id: "asc" }] }),
    ]);
    return { today, plan:plans[0] ?? null, plans, articles, words };
  }

  @Get("today")
  async today() {
    const day = localDay();
    const [articles, due, plan] = await Promise.all([
      this.db.readingArticle.findMany({ where: receivedOn(day), orderBy:[{readAt:"asc"},{id:"desc"}], select: { id:true, title: true, readAt: true } }),
      this.db.readingWord.count({ where: { nextReview: { lte: day } } }),
      this.db.readingPlan.findFirst({ orderBy:[{enabled:"desc"},{hour:"asc"}], select: { enabled: true, hour: true, lastError: true } }),
    ]);
    return { article:articles[0] ?? null, count:articles.length, due, plan };
  }

  @Get("catalog")
  async catalog(){
    const today=localDay();
    const [plans,received,read,words,due]=await Promise.all([
      this.db.readingPlan.findMany({orderBy:{id:"asc"}}),
      this.db.readingArticle.count({where:receivedOn(today)}),
      this.db.readingArticle.count({where:{readAt:{not:null}}}),
      this.db.readingWord.count(),
      this.db.readingWord.count({where:{nextReview:{lte:today}}}),
    ]);
    return {today,plans,received,read,words,due};
  }

  @Get("articles")
  listArticles(@Query("page") page="1",@Query("source") source?:string){
    const number=pageIndex(page);
    const planId=source===undefined?undefined:pageIndex(source);
    const where:Prisma.ReadingArticleWhereInput=planId?{OR:[{planId},{receipts:{some:{planId}}}]}:{};
    return this.db.$transaction(async tx=>{
      const bounds=pageBounds(number,await tx.readingArticle.count({where}),20);
      const items=await tx.readingArticle.findMany({where,select:summaries,orderBy:[{day:"desc"},{id:"desc"}],
        skip:(bounds.page-1)*bounds.pageSize,take:bounds.pageSize});
      return {...bounds,items};
    });
  }

  @Get("words")
  listWords(@Query("page") page="1",@Query("q") q?:string,@Query("due") due?:string){
    const number=pageIndex(page);
    const text=typeof q==="string"?q.trim().slice(0,120):"";
    const where:Prisma.ReadingWordWhereInput={
      ...(due==="1"?{nextReview:{lte:localDay()}}:{}),
      ...(text?{OR:[{word:{contains:text.toLowerCase()}},{note:{contains:text}}]}:{}),
    };
    return this.db.$transaction(async tx=>{
      const bounds=pageBounds(number,await tx.readingWord.count({where}),due==="1"?10:30);
      const items=await tx.readingWord.findMany({where,orderBy:[{nextReview:"asc"},{id:"asc"}],
        include:due==="1"?{contexts}:undefined,skip:(bounds.page-1)*bounds.pageSize,take:bounds.pageSize});
      return {...bounds,items};
    });
  }

  @Get("words/:id")
  async wordDetails(@Param("id",ParseIntPipe) id:number){
    const word=await this.db.readingWord.findUnique({where:{id},include:{contexts}});
    if(!word)throw new NotFoundException("生词不存在");
    return word;
  }

  @Put("plan")
  save(@Body(new ZodPipe(Plan)) dto: z.infer<typeof Plan>) {
    return this.db.readingPlan.upsert({ where: { id: 1 }, create: { ...dto, id: 1 }, update: { ...dto, lastAttempt: null, lastError: null } });
  }

  @Post("plans")
  async add(@Body(new ZodPipe(Plan)) dto: z.infer<typeof Plan>) {
    if (await this.db.readingPlan.findFirst({where:{url:dto.url}})) throw new BadRequestException("已订阅该地址");
    return this.db.readingPlan.create({data:dto});
  }

  @Put("plans/:id")
  async edit(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(Plan)) dto: z.infer<typeof Plan>) {
    if (await this.db.readingPlan.findFirst({where:{url:dto.url,id:{not:id}}})) throw new BadRequestException("已订阅该地址");
    return this.db.readingPlan.update({where:{id},data:{...dto,lastAttempt:null,lastError:null}});
  }

  @Delete("plans/:id")
  async removePlan(@Param("id", ParseIntPipe) id: number) {
    await this.db.readingPlan.delete({where:{id}});
    return {ok:true};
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
    const article = await this.db.readingArticle.findUnique({ where: { id }, include: {
      highlights:{orderBy:[{paragraph:"asc"},{startOffset:"asc"},{id:"asc"}]},
      receipts:{select:{planId:true,plan:{select:{label:true,readerMode:true}}}},
    } });
    if (!article) throw new NotFoundException("文章不存在");
    return article;
  }

  @Get("articles/:id/reader-words")
  async knownWords(@Param("id",ParseIntPipe) id:number){
    const item=await this.db.readingArticle.findUnique({where:{id},select:{body:true}});
    if(!item)throw new NotFoundException("文章不存在");
    const words=[...new Set((item.body.match(readerWords)??[]).filter(w=>w.length<=100).map(w=>w.toLowerCase()))];
    const matches=[];
    for(let index=0;index<words.length;index+=400)
      matches.push(...await this.db.readingWord.findMany({where:{word:{in:words.slice(index,index+400)}}}));
    return matches;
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
    const text=(await this.article(articleId)).body.split("\n")[dto.paragraph];
    if(text===undefined)throw new BadRequestException("段落不存在");
    const startOffset=dto.startOffset??-1;
    const endOffset=dto.endOffset??-1;
    if(endOffset>text.length||(startOffset>=0&&!text.slice(startOffset,endOffset).trim()))throw new BadRequestException("批注范围无效");
    return this.db.readingHighlight.upsert({
      where: { articleId_paragraph_startOffset_endOffset: { articleId, paragraph: dto.paragraph,startOffset,endOffset } },
      create: { articleId, paragraph:dto.paragraph,note:dto.note,startOffset,endOffset }, update: { note: dto.note },
    });
  }

  @Delete("highlights/:id")
  removeHighlight(@Param("id", ParseIntPipe) id: number) {
    return this.db.readingHighlight.deleteMany({ where: { id } });
  }

  @Put("words")
  word(@Body(new ZodPipe(Word)) dto: z.infer<typeof Word>) {
    const {location,...fields}=dto;
    return this.db.$transaction(async tx=>{
      const article=location?await tx.readingArticle.findUnique({where:{id:location.articleId},select:{body:true}}):null;
      const paragraph=location?article?.body.split("\n")[location.paragraph]:undefined;
      if(location&&(!paragraph||paragraph.slice(location.offset,location.offset+fields.word.length).toLowerCase()!==fields.word))
        throw new BadRequestException("词条与原文位置不匹配");
      const word=await tx.readingWord.upsert({
        where:{word:fields.word},create:{...fields,nextReview:localDay()},
        update:location?{note:fields.note}:fields,
      });
      if(location&&paragraph){
        const {articleId,paragraph:index,offset}=location;
        const keys={wordId:word.id,articleId,paragraph:index,offset};
        const before=paragraph.slice(0,offset).split(/(?<=[.!?])\s+/).at(-1)??"";
        const after=paragraph.slice(offset).split(/(?<=[.!?])\s+/)[0]??"";
        const text=before.slice(-400)+after.slice(0,600);
        await tx.readingWordContext.upsert({where:{wordId_articleId_paragraph_offset:keys},create:{...keys,text},update:{}});
      }
      return word;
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

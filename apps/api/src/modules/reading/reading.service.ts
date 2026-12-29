import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import { Interval, Timeout } from "@nestjs/schedule";
import { localDay } from "@lifeos/shared";
import { PrismaService } from "../../prisma/prisma.service";
import type { ReadingPlan } from "@prisma/client";
import { download, feedUrl, parseArticles } from "./feed";

@Injectable()
export class ReadingService {
  private readonly logger = new Logger(ReadingService.name);
  private active?: Promise<void>;
  private writes:Promise<unknown> = Promise.resolve();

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
    const plans = await this.db.readingPlan.findMany({ where: { enabled: true } });
    if (!plans.length && manual) throw new BadRequestException("请先启用订阅");
    const errors: string[] = [];
    const pending=[...plans];
    await Promise.all(Array.from({length:Math.min(4,pending.length)},async()=>{
      for(let plan=pending.shift();plan;plan=pending.shift()){
        try { await this.fetchPlan(plan, manual); }
        catch (e) { errors.push(plan.label + " · " + (e instanceof BadRequestException ? e.message : "获取失败")); }
      }
    }));
    if (errors.length === plans.length && errors.length) throw new BadRequestException(errors.join("、"));
  }

  private persist<T>(run:()=>Promise<T>){
    const write=this.writes.then(run);
    this.writes=write.catch(()=>undefined);
    return write;
  }

  private async fetchPlan(plan: ReadingPlan, manual: boolean) {
    const now = new Date();
    const day = localDay(now);
    if (!manual && (!plan.enabled || now.getHours() < plan.hour ||
      (plan.lastAttempt && localDay(plan.lastAttempt) === day && now.getTime() - plan.lastAttempt.getTime() < 3600_000))) return;
    const daily=plan.mode!=="all";
    if(daily&&(await this.db.readingReceipt.findUnique({where:{planId_dailySlot:{planId:plan.id,dailySlot:day}}})
      ||await this.db.readingArticle.findUnique({where:{planId_day:{planId:plan.id,day}},select:{id:true}})))return;

    const where = { id: plan.id, updatedAt: plan.updatedAt };
    try {
      const url = feedUrl(plan.url);
      const xml=await download(url);
      let parsed: ReturnType<typeof parseArticles>;
      try { parsed=parseArticles(xml,url); }
      catch { throw new BadRequestException("订阅源不是有效的 RSS 或 Atom 格式"); }
      const candidates=[...new Map(parsed.map(item=>[item.sourceKey,item])).values()];
      await this.persist(()=>this.db.$transaction(async tx=>{
        const result=await tx.readingPlan.updateMany({where,data:{lastAttempt:now,lastSuccess:now,lastError:null}});
        if(!result.count||!candidates.length)return;
        const known = await tx.readingArticle.findMany({
          where:{sourceKey:{in:candidates.map(item=>item.sourceKey)}},
          select:{id:true,sourceKey:true,planId:true,body:true,receipts:{where:{planId:plan.id},select:{id:true}}},
        });
        const existing=new Map(known.map(item=>[item.sourceKey,item]));
        const unread=candidates.filter(item=>{
          const article=existing.get(item.sourceKey);
          return article?.planId!==plan.id&&!article?.receipts.length;
        });
        const selected=daily?unread.slice(0,1):unread;
        if(!selected.length)return;
        const create=selected.filter(item=>!existing.has(item.sourceKey)).map(({published,...item})=>({
          ...item,day,planId:daily?plan.id:null,
        }));
        if(create.length)await tx.readingArticle.createMany({data:create});
        for(const item of selected){
          const previous=existing.get(item.sourceKey);
          if(previous&&!previous.body&&item.body)
            await tx.readingArticle.update({where:{id:previous.id},data:{body:item.body}});
        }
        const articles=await tx.readingArticle.findMany({where:{sourceKey:{in:selected.map(item=>item.sourceKey)}},select:{id:true}});
        await tx.readingReceipt.createMany({data:articles.map(article=>({
          planId:plan.id,articleId:article.id,receivedDay:day,dailySlot:daily?day:null,
        }))});
      }));
    } catch (e) {
      const message = e instanceof BadRequestException ? e.message : "订阅读取失败，请检查地址、网络或订阅源大小";
      await this.persist(()=>this.db.readingPlan.updateMany({ where, data: { lastAttempt: now, lastError: message } }));
      throw new BadRequestException(message);
    }
  }
}

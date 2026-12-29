import { reminderWindow } from "./reminder";
import { BadGatewayException, BadRequestException, Body, ConflictException, Controller, Delete, Get, Injectable, Post, Put } from "@nestjs/common";
import {createHash,randomUUID} from "node:crypto";
import { Interval, Timeout } from "@nestjs/schedule";
import { lookup } from "node:dns";
import { request } from "node:https";
import ipaddr from "ipaddr.js";
import { dayDiff,localDay } from "@lifeos/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { feedUrl } from "../reading/feed";
import {z} from "zod";
import {ZodPipe} from "../../common/zod.pipe";

const config = z.object({url:z.string().trim().max(2048),mode:z.enum(["http","code","errcode"]).default("http")});
const demo = {event:"renewal.test",key:"example/test",id:0,name:"示例事项",category:"other",dueDay:"2030-01-01",daysRemaining:1,text:"LifeOS 到期提醒测试"};
type Config = z.infer<typeof config>;
const retryDelay=15*60*1000;
const replayKey=(url:string,key:string)=>"replay/"+createHash("sha256").update(url).digest("hex")+"/"+key;
function endpoint(url:string){
  try{return feedUrl(url)}catch{throw new BadRequestException("请填写公网 HTTPS 地址")}
}

@Injectable()
export class RenewalNotifier {
  constructor(private readonly db: PrismaService) {}
  private busy = false;

  async send(url: string, body: object, mode="http") {
    await new Promise<void>((resolve, reject) => {
      const req = request(endpoint(url), {
        method: "POST", family: 4, agent: false, signal: AbortSignal.timeout(8000),
        headers: { "Content-Type": "application/json" },
        lookup(host, _, cb) {
          lookup(host, 4, (err, address) => {
            if (err || ipaddr.parse(address).range() !== "unicast") cb(new Error("invalid host"), "", 4);
            else cb(null, address, 4);
          });
        },
      }, res => {
        const status = res.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          res.destroy();
          reject(new Error("HTTP 请求未获成功响应"));
          return;
        }
        res.on("error",reject);
        if(mode==="http"){res.resume();resolve();return}
        const chunks:Buffer[]=[];
        let bytes=0;
        res.on("data",(chunk:Buffer)=>{
          bytes+=chunk.length;
          if(bytes>16384){res.destroy();reject(new Error("回执超过长度限制"));return}
          chunks.push(chunk);
        });
        res.on("end",()=>{
          try {
            const receipt=JSON.parse(Buffer.concat(chunks).toString("utf8"));
            if(receipt?.[mode]===0){resolve();return}
          }catch { /* Invalid receipts fail closed. */ }
          reject(new Error("业务回执未确认成功"));
        });
      });
      req.on("error", reject);
      req.end(JSON.stringify(body));
    });
  }

  @Timeout(5000)
  start() { return this.tick(); }

  async candidates() {
    const today=localDay();
    const earliest=new Date(today+"T12:00:00");
    earliest.setDate(earliest.getDate()-7);
    const rows=await this.db.renewal.findMany({where:{completedAt:null,dueDay:{gte:localDay(earliest)}},orderBy:[{dueDay:"asc"},{id:"asc"}]});
    return rows.flatMap(row=>{
      const remaining=dayDiff(today,row.dueDay);
      if(remaining>=0&&!reminderWindow(today,row).expiring)return [];
      const event=remaining<=0?"renewal.due":"renewal.upcoming";
      const key=[event,row.id,row.dueDay].join("/");
      return [{row,event,key,remaining}];
    });
  }

  @Interval(900_000)
  async tick(onlyKey?: string) {
    if (this.busy) return;
    this.busy = true;
    try {
      const hook = await this.db.renewalHook.findUnique({where:{id:1}});
      if (!hook) return;
      let failed = false;
      let delivered = false;
      for (const {row,event,key,remaining} of await this.candidates()) {
        if(onlyKey&&key!==onlyKey)continue;
        const current=await this.db.renewalHook.findUnique({where:{id:1}});
        if(!current||current.url!==hook.url||current.receiptMode!==hook.receiptMode)break;
        const scoped=replayKey(hook.url,key);
        const replay=await this.db.renewalDelivery.findUnique({where:{key:scoped}});
        const original=await this.db.renewalDelivery.findUnique({where:{key}});
        const attempt=replay??original;
        if(attempt?.status==="sent")continue;
        if(attempt?.status==="failed"&&Date.now()-attempt.sentAt.getTime()<retryDelay){failed=true;continue}
        const storageKey=replay?scoped:key;
        const deliveryKey=replay?scoped:key;
        let status="sent";
        try {
          await this.send(hook.url,{event,key:deliveryKey,id:row.id,name:row.name,category:row.category,dueDay:row.dueDay,daysRemaining:remaining,
            delayed:remaining<0,text:row.name+(remaining<0?" 已于 "+row.dueDay+" 到期（延迟提醒）":remaining?" 将于 "+row.dueDay+" 到期":" 今天到期")},hook.receiptMode);
          delivered = true;
        } catch { failed = true;status="failed"; }
        const sentAt=new Date();
        await this.db.renewalDelivery.upsert({where:{key:storageKey},create:{key:storageKey,status,sentAt},update:{status,sentAt}});
      }
      await this.db.renewalHook.updateMany({where:{id:1,url:hook.url},data:{
        lastError:failed ? "投递失败，请检查地址和响应状态。提醒期内每 15 分钟重试。" : onlyKey ? undefined : null,
        ...(delivered ? {sentAt:new Date()} : {}),
      }});
    } finally { this.busy = false; }
  }
}

@Controller("renewal-webhook")
export class RenewalWebhookController {
  constructor(private readonly db: PrismaService, private readonly notifier: RenewalNotifier) {}
  private readonly verified=new Map<string,{url:string;mode:string;until:number}>();

  @Get()
  async status() {
    const hook = await this.db.renewalHook.findUnique({where:{id:1}});
    if(!hook)return {host:null};
    const candidates=await this.notifier.candidates();
    const keys=candidates.flatMap(({key})=>[key,replayKey(hook.url,key)]);
    const records=await this.db.renewalDelivery.findMany({where:{key:{in:keys}}});
    const byKey=new Map(records.map(r=>[r.key,r]));
    const attempts=candidates.map(({row,key,event})=>{
      const original=byKey.get(key);
      const record=byKey.get(replayKey(hook.url,key))??original;
      return {key,id:row.id,name:row.name,event,dueDay:row.dueDay,status:record?.status,
        canReplay:original?.status==="sent"||record?.status==="sent",
        at:record?.sentAt,retryAt:record?.status==="failed"?new Date(record.sentAt.getTime()+retryDelay):null};
    });
    return {host:new URL(hook.url).host,mode:hook.receiptMode,sentAt:hook.sentAt,error:hook.lastError,attempts};
  }

  @Get("example")
  example(){return demo}

  @Post("test")
  async test(@Body(new ZodPipe(config)) body:Config){
    const url=endpoint(body.url).href;
    try{await this.notifier.send(url,demo,body.mode)}
    catch{throw new BadGatewayException("试发未通过，请核对接收地址与回执规则")}
    for(const [token,entry] of this.verified)if(entry.until<=Date.now())this.verified.delete(token);
    if(this.verified.size>=32)this.verified.delete(this.verified.keys().next().value!);
    const token=randomUUID();
    this.verified.set(token,{url,mode:body.mode,until:Date.now()+5*60*1000});
    return {token,mode:body.mode};
  }

  @Put()
  async save(@Body(new ZodPipe(config.extend({
    token:z.string().uuid(), replay:z.array(z.string().max(120)).max(200).default([]),
  }))) body:Config&{token:string;replay:string[]}) {
    const url=endpoint(body.url).href;
    const verified=this.verified.get(body.token);
    if(!verified||verified.url!==url||verified.mode!==body.mode||verified.until<=Date.now())
      throw new ConflictException("请先为该接收地址和回执规则试发");
    const eligible=new Set((await this.notifier.candidates()).map(r=>r.key));
    await this.db.$transaction(async tx=>{
      const previous=await tx.renewalHook.findUnique({where:{id:1}});
      if(body.replay.length&&(!previous||previous.url===url))throw new ConflictException("只有更换接收地址时可补发");
      for(const key of new Set(body.replay)){
        const valid=eligible.has(key)&&await tx.renewalDelivery.findFirst({
          where:{key:{in:[key,replayKey(previous!.url,key)]},status:"sent"},
        });
        if(!valid)throw new ConflictException("部分补发选项已变化，请重新核对");
        const scoped=replayKey(url,key);
        await tx.renewalDelivery.upsert({where:{key:scoped},create:{key:scoped,status:"pending"},update:{}});
      }
      await tx.renewalHook.upsert({where:{id:1},create:{id:1,url,receiptMode:body.mode},
        update:{url,receiptMode:body.mode,lastError:null,sentAt:null}});
    });
    this.verified.delete(body.token);
    void this.notifier.tick().catch(() => undefined);
    return this.status();
  }

  @Post("retry")
  async retry(@Body("key") key:string){
    const hook=await this.db.renewalHook.findUnique({where:{id:1}});
    if(!hook||!(await this.notifier.candidates()).some(r=>r.key===key))throw new ConflictException("提醒已不在投递范围");
    const scoped=replayKey(hook.url,key);
    const row=await this.db.renewalDelivery.findUnique({where:{key:scoped}})
      ??await this.db.renewalDelivery.findUnique({where:{key}});
    if(row?.status!=="failed")throw new ConflictException("该提醒当前无需重试");
    await this.db.renewalDelivery.updateMany({where:{key:row.key,status:"failed"},data:{status:"pending"}});
    await this.notifier.tick(key);
    return this.status();
  }

  @Delete()
  async disable() {
    await this.db.renewalHook.deleteMany();
    return {ok:true};
  }
}

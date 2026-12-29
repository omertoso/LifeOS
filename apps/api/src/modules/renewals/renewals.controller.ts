import {recycle} from "../backup/recycle";
import { reminderWindow } from "./reminder";
import { Body, ConflictException, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post } from "@nestjs/common";
import { z } from "zod";
import { isRealDay } from "@lifeos/shared";
import { localDay } from "@lifeos/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";

const CreateRenewal = z.object({
  name: z.string().trim().min(1, "名称不能为空").max(120),
  category: z.enum(["domain", "cert", "subscription", "contract", "account", "other"]).default("subscription"),
  dueDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式应为 YYYY-MM-DD").refine(isRealDay, "日期不存在"),
  remindDaysBefore: z.number().int().min(1).max(365).default(30),
  cycleDays: z.number().int().min(1).max(3650).optional(), // 周期性：如年付 365
  calendarPeriod: z.enum(["month","year"]).optional(),
  note: z.string().trim().max(500).optional(),
});

const UpdateRenewal = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  category: z.enum(["domain", "cert", "subscription", "contract", "account", "other"]).optional(),
  dueDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isRealDay, "日期不存在").optional(),
  remindDaysBefore: z.number().int().min(1).max(365).optional(),
  cycleDays: z.number().int().min(1).max(3650).nullish(),
  calendarPeriod: z.enum(["month","year"]).nullish(),
  note: z.string().trim().max(500).nullish(),
});

const CATEGORY_LABEL: Record<string, string> = {
  domain: "域名", cert: "证书", subscription: "订阅", contract: "合同", account: "开发者账号", other: "其他",
};

@Controller("renewals")
export class RenewalsController {
  constructor(private readonly db: PrismaService) {}

  /** 全部续费项：按临近程度排序 + 剩余天数 + 是否已进入提醒窗口 */
  @Get()
  async list() {
    const rows = await this.db.renewal.findMany({ where:{completedAt:null},orderBy: { dueDay: "asc" } });
    const today = localDay();
    return rows.map((r) => {
      const {daysLeft: left, expiring} = reminderWindow(today, r);
      return {
        id: r.id,
        name: r.name,
        category: r.category,
        category_label: CATEGORY_LABEL[r.category] ?? r.category,
        dueDay: r.dueDay,
        createdAt: r.createdAt,
        remindDaysBefore: r.remindDaysBefore,
        cycleDays: r.cycleDays,
        calendarPeriod:r.calendarPeriod,
        note: r.note,
        daysLeft: left,
        expiring,
        overdue: left < 0,
      };
    });
  }

  @Post()
  create(@Body(new ZodPipe(CreateRenewal)) dto: z.infer<typeof CreateRenewal>) {
    return this.db.renewal.create({ data: {...dto,
      ...(dto.calendarPeriod ? {cycleDays:null,anchorDay:Number(dto.dueDay.slice(8))} : {}),
    } });
  }

  @Patch(":id")
  async update(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(UpdateRenewal)) dto: z.infer<typeof UpdateRenewal>) {
    return this.db.$transaction(async tx => {
      const current=await tx.renewal.findUniqueOrThrow({where:{id}});
      if(current.completedAt)throw new ConflictException("请先恢复已处理事项");
      const calendarPeriod=dto.calendarPeriod!==undefined ? dto.calendarPeriod :
        dto.cycleDays!==undefined ? null : current.calendarPeriod;
      const anchorDay=calendarPeriod
        ? dto.dueDay && dto.dueDay!==current.dueDay || calendarPeriod!==current.calendarPeriod
          ? Number((dto.dueDay??current.dueDay).slice(8)) : current.anchorDay
        : null;
      return tx.renewal.update({where:{id},data:{...dto,calendarPeriod,anchorDay,
        ...(calendarPeriod?{cycleDays:null}:{})}});
    });
  }

  @Get("history")
  history() {
    return this.db.renewal.findMany({where:{completedAt:{not:null}},orderBy:[{completedAt:"desc"},{id:"desc"}]});
  }

  @Post(":id/reopen")
  async reopen(@Param("id", ParseIntPipe) id:number) {
    await this.db.renewal.updateMany({where:{id,completedAt:{not:null}},data:{completedAt:null}});
    return {ok:true};
  }

  @Post(":id/renewed")
  async renewed(@Param("id", ParseIntPipe) id: number,@Body("expectedDay") expectedDay?:string) {
    return this.db.$transaction(async tx=>{
      const r=await tx.renewal.findUniqueOrThrow({where:{id}});
      if(r.completedAt)return {ok:true,rolled:false};
      if(expectedDay!==undefined&&expectedDay!==r.dueDay)throw new ConflictException("到期日已更新，请重新核对");
      if(r.calendarPeriod||r.cycleDays){
        const next=new Date(r.dueDay+"T12:00:00");
        if(r.calendarPeriod){
          const anchor=r.anchorDay??next.getDate();
          next.setDate(1);
          next.setMonth(next.getMonth()+(r.calendarPeriod==="year"?12:1));
          const last=new Date(next.getFullYear(),next.getMonth()+1,0).getDate();
          next.setDate(Math.min(last,anchor));
        }else next.setDate(next.getDate()+r.cycleDays!);
        const dueDay=localDay(next);
        await tx.renewal.update({where:{id},data:{dueDay}});
        return {ok:true,rolled:true,dueDay};
      }
      await tx.renewal.update({where:{id},data:{completedAt:new Date()}});
      return {ok:true,rolled:false};
    });
  }

  @Delete(":id")
  async remove(@Param("id", ParseIntPipe) id: number) {
    return recycle(this.db,"renewal",id);
  }
}

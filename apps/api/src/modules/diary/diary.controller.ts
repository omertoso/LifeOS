import {recycle} from "../backup/recycle";
import { BadRequestException, Body, Controller, Delete, Get, Param, ParseIntPipe, Put, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { MOODS, localDay } from "@lifeos/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^[1-9]\d{3}-(0[1-9]|1[012])$/;

const CreateEntry = z.object({
  day: z.string().regex(DAY_RE).optional(),
  mood: z.enum(MOODS).nullish(),
  heading: z.string().trim().max(120).optional(),
  body: z.string().min(1, "正文不能为空").max(20000),
});

const UpdateEntry = z.object({
  day: z.string().regex(DAY_RE).optional(),
  mood: z.enum(MOODS).nullish(),
  heading: z.string().trim().max(120).nullish(),
  body: z.string().min(1).max(20000).optional(),
});

@Controller("diary")
export class DiaryController {
  constructor(private readonly db: PrismaService) {}

  @Get("months")
  async months(){
    const rows=await this.db.$queryRaw<{month:string}[]>`SELECT DISTINCT substr(day,1,7) AS month FROM "DiaryEntry" ORDER BY month DESC`;
    return rows.map(r=>r.month).filter(month=>MONTH_RE.test(month));
  }

  /** 日记列表：month 过滤某月，否则返回最近 60 篇 */
  @Get()
  list(@Query("month") month?: string,@Query("page") page?:string) {
    const where=month&&MONTH_RE.test(month)?{day:{gte:`${month}-01`,lt:nextMonth(month)}}:{};
    if(page!==undefined){
      if(!/^[1-9]\d{0,6}$/.test(page)||(month&&!MONTH_RE.test(month)))throw new BadRequestException("页码或月份无效");
      return this.db.$transaction(async tx=>{
        const total=await tx.diaryEntry.count({where});
        const pageSize=60;
        const current=Math.min(Number(page),Math.max(1,Math.ceil(total/pageSize)));
        const items=await tx.diaryEntry.findMany({where,orderBy:[{day:"desc"},{id:"desc"}],
          skip:(current-1)*pageSize,take:pageSize});
        return {items,total,page:current,pageSize};
      });
    }
    return this.db.diaryEntry.findMany({
      where,
      orderBy: [{ day: "desc" }, { id: "desc" }],
      take: 60,
    });
  }

  @Post()
  create(@Body(new ZodPipe(CreateEntry)) dto: z.infer<typeof CreateEntry>) {
    return this.db.diaryEntry.create({ data: { ...dto, day: dto.day ?? localDay() } });
  }

  @Put(":id")
  async update(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(UpdateEntry)) dto: z.infer<typeof UpdateEntry>) {
    await this.db.diaryEntry.update({ where: { id }, data: dto });
    return this.db.diaryEntry.findUniqueOrThrow({ where: { id } });
  }

  @Delete(":id")
  async remove(@Param("id", ParseIntPipe) id: number) {
    return recycle(this.db,"diary",id);
  }
}

function nextMonth(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(y, m, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

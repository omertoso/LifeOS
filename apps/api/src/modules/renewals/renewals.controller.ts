import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post } from "@nestjs/common";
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
  note: z.string().trim().max(500).optional(),
});

const UpdateRenewal = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  category: z.enum(["domain", "cert", "subscription", "contract", "account", "other"]).optional(),
  dueDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isRealDay, "日期不存在").optional(),
  remindDaysBefore: z.number().int().min(1).max(365).optional(),
  cycleDays: z.number().int().min(1).max(3650).nullish(),
  note: z.string().trim().max(500).nullish(),
});

const CATEGORY_LABEL: Record<string, string> = {
  domain: "域名", cert: "证书", subscription: "订阅", contract: "合同", account: "开发者账号", other: "其他",
};

/** 天数差：dueDay - today */
function daysUntil(dueDay: string): number {
  const due = new Date(`${dueDay}T00:00:00`).getTime();
  const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00").getTime();
  return Math.round((due - today) / 86400_000);
}

@Controller("renewals")
export class RenewalsController {
  constructor(private readonly db: PrismaService) {}

  /** 全部续费项：按临近程度排序 + 剩余天数 + 是否已进入提醒窗口 */
  @Get()
  async list() {
    const rows = await this.db.renewal.findMany({ orderBy: { dueDay: "asc" } });
    return rows.map((r) => {
      const left = daysUntil(r.dueDay);
      return {
        id: r.id,
        name: r.name,
        category: r.category,
        category_label: CATEGORY_LABEL[r.category] ?? r.category,
        dueDay: r.dueDay,
        createdAt: r.createdAt,
        remindDaysBefore: r.remindDaysBefore,
        cycleDays: r.cycleDays,
        note: r.note,
        daysLeft: left,
        expiring: left >= 0 && left <= r.remindDaysBefore,
        overdue: left < 0,
      };
    });
  }

  @Post()
  create(@Body(new ZodPipe(CreateRenewal)) dto: z.infer<typeof CreateRenewal>) {
    return this.db.renewal.create({ data: dto });
  }

  @Patch(":id")
  async update(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(UpdateRenewal)) dto: z.infer<typeof UpdateRenewal>) {
    await this.db.renewal.update({ where: { id }, data: dto });
    return this.db.renewal.findUniqueOrThrow({ where: { id } });
  }

  /** 已完成续费：周期性按 cycleDays 顺延，一次性直接删除 */
  @Post(":id/renewed")
  async renewed(@Param("id", ParseIntPipe) id: number) {
    const r = await this.db.renewal.findUniqueOrThrow({ where: { id } });
    if (r.cycleDays) {
      const next = new Date(`${r.dueDay}T00:00:00`);
      next.setDate(next.getDate() + r.cycleDays);
      // 用本地时区取日期：toISOString() 会转成 UTC，本地零点会落到前一天
      const dueDay = localDay(next);
      await this.db.renewal.update({ where: { id }, data: { dueDay } });
      return { ok: true, rolled: true, dueDay };
    }
    await this.db.renewal.delete({ where: { id } });
    return { ok: true, rolled: false };
  }

  @Delete(":id")
  async remove(@Param("id", ParseIntPipe) id: number) {
    await this.db.renewal.delete({ where: { id } });
    return { ok: true };
  }
}

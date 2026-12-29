import {recycle} from "../backup/recycle";
import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";

const CreateLead = z.object({
  name: z.string().trim().min(1, "名称不能为空").max(120), // 谁
  source: z.string().trim().max(120).optional(), // 来自哪里
  projectId: z.number().int().positive().optional(), // 关联项目
  lastTouchDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), // 最近跟进
  nextAction: z.string().trim().max(200).optional(), // 下次动作
  amount: z.number().positive().max(10_000_000).optional(), // 涉及金额（元）
  status: z.enum(["open", "won", "lost"]).default("open"),
  note: z.string().trim().max(500).optional(),
});

const UpdateLead = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  source: z.string().trim().max(120).nullish(),
  projectId: z.number().int().positive().nullish(),
  lastTouchDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  nextAction: z.string().trim().max(200).nullish(),
  amount: z.number().positive().max(10_000_000).nullish(),
  status: z.enum(["open", "won", "lost"]).optional(),
  note: z.string().trim().max(500).nullish(),
});

const STATUS_LABEL: Record<string, string> = { open: "跟进中", won: "已成交", lost: "已关闭" };

@Controller("leads")
export class LeadsController {
  constructor(private readonly db: PrismaService) {}

  /** 线索列表：跟进中在前，附带项目名与金额（元） */
  @Get()
  async list(@Query("status") status?: string) {
    const rows = await this.db.lead.findMany({
      where: status ? { status } : undefined,
      orderBy: { createdAt: "desc" },
      include: { project: { select: { name: true } } },
    });
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      source: r.source,
      projectId: r.projectId,
      projectName: r.project?.name ?? null,
      lastTouchDay: r.lastTouchDay,
      nextAction: r.nextAction,
      amountYuan: r.amountCents != null ? r.amountCents / 100 : null,
      status: r.status,
      status_label: STATUS_LABEL[r.status] ?? r.status,
      note: r.note,
    }));
  }

  @Post()
  create(@Body(new ZodPipe(CreateLead)) dto: z.infer<typeof CreateLead>) {
    const { amount, ...rest } = dto;
    return this.db.lead.create({
      data: { ...rest, amountCents: amount != null ? Math.round(amount * 100) : null },
    });
  }

  @Patch(":id")
  async update(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(UpdateLead)) dto: z.infer<typeof UpdateLead>) {
    const { amount, ...rest } = dto;
    await this.db.lead.update({
      where: { id },
      data: { ...rest, amountCents: amount != null ? Math.round(amount * 100) : amount === null ? null : undefined },
    });
    return this.db.lead.findUniqueOrThrow({ where: { id } });
  }

  /** 记一次跟进：更新最近跟进日期为今天 */
  @Post(":id/touch")
  async touch(@Param("id", ParseIntPipe) id: number) {
    const today = new Date().toISOString().slice(0, 10);
    await this.db.lead.update({ where: { id }, data: { lastTouchDay: today } });
    return { ok: true, day: today };
  }

  @Delete(":id")
  async remove(@Param("id", ParseIntPipe) id: number) {
    return recycle(this.db,"lead",id);
  }
}

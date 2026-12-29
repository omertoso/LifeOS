import {recycle} from "../backup/recycle";
import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { isRealDay } from "@lifeos/shared";
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, centsToYuan, firstDayOfMonth, localDay, localMonth, shiftMonth, yuanToCents } from "@lifeos/shared";
import { parseQianjiCsv, toQianjiCsv } from "./qianji";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";

const MONTH_RE = /^\d{4}-\d{2}$/;

const CreateEntry = z.object({
  kind: z.enum(["expense", "income"]).default("expense"),
  amount: z.number().positive().max(10_000_000, "金额过大"), // 元
  category: z.string().trim().min(1).max(20),
  memo: z.string().trim().max(200).optional(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isRealDay, "日期不存在").optional(),
  projectId: z.number().int().positive().nullish(),
});

const UpdateEntry = z.object({
  kind: z.enum(["expense", "income"]).optional(),
  amount: z.number().positive().max(10_000_000).optional(),
  category: z.string().trim().min(1).max(20).optional(),
  memo: z.string().trim().max(200).nullish(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isRealDay, "日期不存在").optional(),
  projectId: z.number().int().positive().nullish(),
});

const WITH_PROJECT = { project: { select: { id: true, name: true } } } as const;

@Controller("ledger")
export class LedgerController {
  constructor(private readonly db: PrismaService) {}

  /** 某月流水（默认当月），按日期倒序；projectId 可按项目筛（none=未挂项目） */
  @Get()
  list(@Query("month") month?: string, @Query("projectId") projectId?: string) {
    const [gte, lt] = monthBounds(month);
    return this.db.ledgerEntry.findMany({
      where: {
        spentOn: { gte, lt },
        ...(projectId === "none" ? { projectId: null } : projectId ? { projectId: Number(projectId) } : {}),
      },
      orderBy: [{ spentOn: "desc" }, { id: "desc" }],
      include: WITH_PROJECT,
      take: 400,
    });
  }

  @Post()
  create(@Body(new ZodPipe(CreateEntry)) dto: z.infer<typeof CreateEntry>) {
    const { amount, day, ...rest } = dto;
    return this.db.ledgerEntry.create({
      data: { ...rest, cents: yuanToCents(amount), spentOn: day ?? localDay() },
      include: WITH_PROJECT,
    });
  }

  /** 改一笔：金额改元→分；未传的字段不动 */
  @Patch(":id")
  async update(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(UpdateEntry)) dto: z.infer<typeof UpdateEntry>) {
    const { amount, day, ...rest } = dto;
    await this.db.ledgerEntry.update({
      where: { id },
      data: {
        ...rest,
        ...(amount !== undefined ? { cents: yuanToCents(amount) } : {}),
        ...(day !== undefined ? { spentOn: day } : {}),
      },
    });
    return this.db.ledgerEntry.findUniqueOrThrow({ where: { id }, include: WITH_PROJECT });
  }

  @Delete(":id")
  async remove(@Param("id", ParseIntPipe) id: number) {
    return recycle(this.db,"ledger",id);
  }

  /** 导入一份钱迹 CSV。同一账单号再次导入会更新，不会重复。手记的账不动。 */
  @Post("import")
  async importCsv(@Body(new ZodPipe(z.object({ csv: z.string().min(1, "文件是空的").max(5_000_000) }))) body: { csv: string }) {
    const parsed = parseQianjiCsv(body.csv);
    let imported = 0;
    let updated = 0;
    for (const entry of parsed.entries) {
      const data = {
        kind: entry.kind,
        cents: yuanToCents(entry.amount),
        category: entry.category,
        memo: entry.memo,
        spentOn: entry.day,
        externalId: entry.externalId,
      };
      const existing = await this.db.ledgerEntry.findUnique({ where: { externalId: entry.externalId } });
      if (existing) {
        await this.db.ledgerEntry.update({ where: { id: existing.id }, data });
        updated++;
      } else {
        await this.db.ledgerEntry.create({ data });
        imported++;
      }
    }
    return { imported, updated, skipped: parsed.skipped };
  }

  /** 导出某月流水，列与钱迹 CSV 对齐，方便留档。 */
  @Get("export")
  async exportMonth(@Query("month") month?: string) {
    const [gte, lt] = monthBounds(month);
    const rows = await this.db.ledgerEntry.findMany({
      where: { spentOn: { gte, lt } },
      orderBy: [{ spentOn: "asc" }, { id: "asc" }],
    });
    return { month: monthOf(month), csv: toQianjiCsv(rows) };
  }

  /** 月度汇总 + 分类占比 + 近 6 个月趋势 */
  @Get("summary")
  async summary(@Query("month") month?: string) {
    const current = monthOf(month);
    const [gte, lt] = monthBounds(current);
    const rows = await this.db.ledgerEntry.findMany({ where: { spentOn: { gte, lt } } });

    const incomeCents = sum(rows.filter((r) => r.kind === "income").map((r) => r.cents));
    const expenseCents = sum(rows.filter((r) => r.kind === "expense").map((r) => r.cents));

    // 支出分类占比，降序
    const catCents = new Map<string, number>();
    for (const r of rows.filter((r) => r.kind === "expense")) {
      catCents.set(r.category, (catCents.get(r.category) ?? 0) + r.cents);
    }
    const byCategory = [...catCents.entries()]
      .map(([category, cents]) => ({ category, cents, yuan: centsToYuan(cents), share: expenseCents ? cents / expenseCents : 0 }))
      .sort((a, b) => b.cents - a.cents);

    // 近 6 个月收支趋势（含当月）
    const trend = [];
    for (let i = 5; i >= 0; i--) {
      const m = shiftMonth(current, -i);
      const [mg, ml] = monthBounds(m);
      const mRows = await this.db.ledgerEntry.findMany({ where: { spentOn: { gte: mg, lt: ml } } });
      trend.push({
        month: m,
        incomeYuan: centsToYuan(sum(mRows.filter((r) => r.kind === "income").map((r) => r.cents))),
        expenseYuan: centsToYuan(sum(mRows.filter((r) => r.kind === "expense").map((r) => r.cents))),
      });
    }

    return {
      month: current,
      incomeYuan: centsToYuan(incomeCents),
      expenseYuan: centsToYuan(expenseCents),
      balanceYuan: centsToYuan(incomeCents - expenseCents),
      byCategory,
      trend,
      categories: { expense: EXPENSE_CATEGORIES, income: INCOME_CATEGORIES },
    };
  }
}

function monthOf(month?: string): string {
  return month && MONTH_RE.test(month) ? month : localMonth();
}

/** 某月的 [起始日, 次月起始日) —— 字符串日期可直接做字典序比较 */
function monthBounds(month?: string): [string, string] {
  const m = monthOf(month);
  return [firstDayOfMonth(m), firstDayOfMonth(shiftMonth(m, 1))];
}

function sum(values: number[]): number {
  return values.reduce((acc, v) => acc + v, 0);
}

import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";

const CreateNote = z.object({
  title: z.string().trim().min(1, "标题不能为空").max(200),
  body: z.string().max(50000).default(""),
  tags: z.string().trim().max(200).optional(), // 逗号分隔
  inbox: z.boolean().default(true),
  pinned: z.boolean().default(false),
});

const UpdateNote = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  body: z.string().max(50000).optional(),
  tags: z.string().trim().max(200).nullish(),
  inbox: z.boolean().optional(),
  pinned: z.boolean().optional(),
});

const DAY_MS = 86400_000;

@Controller("notes")
export class NotesController {
  constructor(private readonly db: PrismaService) {}

  /**
   * 笔记列表。
   * view=inbox 收件箱 / view=archive 已沉淀 / q=全文检索（标题+正文，调研报告 §6.1-3）
   */
  @Get()
  list(@Query("view") view?: string, @Query("q") q?: string, @Query("tag") tag?: string, @Query("order") order?: string) {
    const where = {
      ...(view === "inbox" ? { inbox: true } : {}),
      ...(view === "archive" ? { inbox: false } : {}),
      ...(tag ? { tags: { contains: tag } } : {}),
      ...(q
        ? {
            OR: [
              { title: { contains: q } },
              { body: { contains: q } },
            ],
          }
        : {}),
    };
    return this.db.note.findMany({
      where,
      orderBy: order === "createdAsc" || order === "createdDesc"
        ? [{ createdAt: order === "createdAsc" ? "asc" : "desc" }, { id: order === "createdAsc" ? "asc" : "desc" }]
        : order === "updatedAsc" || order === "updatedDesc"
          ? [{ updatedAt: order === "updatedAsc" ? "asc" : "desc" }, { id: "desc" }]
          : [{ pinned: "desc" }, { updatedAt: "desc" }],
      take: 200,
    });
  }

  /** 标签汇总（筛选下拉用） */
  @Get("tags")
  async tags() {
    const rows = await this.db.note.findMany({
      where: { tags: { not: null } },
      distinct: ["tags"],
      select: { tags: true },
    });
    const set = new Set<string>();
    for (const r of rows) {
      for (const t of (r.tags ?? "").split(",")) {
        const trimmed = t.trim();
        if (trimmed) set.add(trimmed);
      }
    }
    return [...set];
  }

  @Post()
  create(@Body(new ZodPipe(CreateNote)) dto: z.infer<typeof CreateNote>) {
    return this.db.note.create({ data: dto });
  }

  @Patch(":id")
  async update(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(UpdateNote)) dto: z.infer<typeof UpdateNote>) {
    await this.db.note.update({ where: { id }, data: dto });
    return this.db.note.findUniqueOrThrow({ where: { id } });
  }

  /** 沉淀：移出收件箱 / 收回收件箱 */
  @Post(":id/settle")
  async settle(@Param("id", ParseIntPipe) id: number) {
    const note = await this.db.note.findUniqueOrThrow({ where: { id } });
    const updated = await this.db.note.update({ where: { id }, data: { inbox: !note.inbox } });
    return { id: updated.id, inbox: updated.inbox };
  }

  @Delete(":id")
  async remove(@Param("id", ParseIntPipe) id: number) {
    await this.db.entityLink.deleteMany({ where: { OR: [{ sourceType: "note", sourceId: id }, { targetType: "note", targetId: id }] } });
    await this.db.note.delete({ where: { id } });
    return { ok: true };
  }

  /** 近 7 天新增笔记数（周报用） */
  @Get("stats/recent")
  async recentCount() {
    const since = new Date(Date.now() - 7 * DAY_MS);
    return { weekCount: await this.db.note.count({ where: { createdAt: { gte: since } } }) };
  }
}

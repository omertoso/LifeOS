import { localDay } from "@lifeos/shared";
import { createHash } from "node:crypto";
import {recycle} from "../backup/recycle";
import { ConflictException, Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";

const Afterword = z.object({
  expectedUpdatedAt: z.string().datetime(),
  text: z.string().trim().min(1).max(2000),
});
const CreateNote = z.object({
  projectId: z.number().int().positive().optional(),
  title: z.string().trim().min(1, "标题不能为空").max(200),
  body: z.string().max(50000).default(""),
  tags: z.string().trim().max(200).optional(), // 逗号分隔
  inbox: z.boolean().default(true),
  pinned: z.boolean().default(false),
});

const UpdateNote = z.object({
  expectedUpdatedAt: z.string().datetime().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  body: z.string().max(50000).optional(),
  tags: z.string().trim().max(200).nullish(),
  inbox: z.boolean().optional(),
  pinned: z.boolean().optional(),
});

const DAY_MS = 86400_000;
const parseTags = (tags: string | null) => (tags ?? "").split(/[,，]/).map(tag => tag.trim()).filter(Boolean);

@Controller("notes")
export class NotesController {
  constructor(private readonly db: PrismaService) {}

  /**
   * 笔记列表。
   * view=inbox 收件箱 / view=archive 已沉淀 / q=全文检索（标题+正文，调研报告 §6.1-3）
   */
  @Get()
  async list(@Query("view") view?: string, @Query("q") q?: string, @Query("tag") tag?: string, @Query("order") order?: string, @Query("include") include?: string) {
    const links = view === "project" ? await this.db.entityLink.findMany({
      where: {OR:[{sourceType:"note",targetType:"project"},{sourceType:"project",targetType:"note"}]},
      select: { sourceType: true, sourceId: true, targetId: true },
    }) : [];
    const linked = links.map(l => l.sourceType === "note" ? l.sourceId : l.targetId);
    const wanted = tag?.trim();
    const tagSets = wanted ? await this.db.note.findMany({
      where: { tags: { contains: wanted } }, distinct: ["tags"], select: { tags: true },
    }) : [];
    const exactTagSets = tagSets.flatMap(({ tags }) => tags && parseTags(tags).includes(wanted!) ? [tags] : []);
    const where = {
      ...(view === "project" ? {id:{in:linked}} : {}),
      ...(view === "personal" ? {reportKey:null} : {}),
      ...(view === "reports" ? {reportKey:{not:null}} : {}),
      ...(view === "inbox" ? { inbox: true } : {}),
      ...(view === "archive" ? { inbox: false } : {}),
      ...(wanted ? { tags: { in: exactTagSets } } : {}),
      ...(q
        ? {
            OR: [
              { title: { contains: q } },
              { body: { contains: q } },
            ],
          }
        : {}),
    };
    const rows = await this.db.note.findMany({
      where,
      orderBy: order === "createdAsc" || order === "createdDesc"
        ? [{ createdAt: order === "createdAsc" ? "asc" : "desc" }, { id: order === "createdAsc" ? "asc" : "desc" }]
        : order === "updatedAsc" || order === "updatedDesc"
          ? [{ updatedAt: order === "updatedAsc" ? "asc" : "desc" }, { id: "desc" }]
          : [{ pinned: "desc" }, { updatedAt: "desc" }],
      take: 200,
    });
    // Keep a deep-linked note reachable even when it falls outside the first page.
    if (include && /^[1-9]\d{0,9}$/.test(include) && Number(include) <= 2147483647 && !rows.some(n => n.id === Number(include))) {
      const requested = await this.db.note.findUnique({ where: { id: Number(include) } });
      if (requested) rows.unshift(requested);
    }
    const protectedNotes=await this.db.entityLink.findMany({where:{targetType:"note",targetId:{in:rows.map(n=>n.id)},relation:{in:["outcome_plan","outcome_confirm"]}},select:{targetId:true}});
    const locked=new Set(protectedNotes.map(l=>l.targetId));
    return rows.map(n=>locked.has(n.id)?{...n,outcomeRecord:true}:n);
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
      for (const tag of parseTags(r.tags)) set.add(tag);
    }
    return [...set];
  }

  @Post()
  create(@Body(new ZodPipe(CreateNote)) dto: z.infer<typeof CreateNote>) {
    const {projectId,...data} = dto;
    return this.db.$transaction(async tx => {
      if (projectId) await tx.project.findUniqueOrThrow({where:{id:projectId}});
      const note = await tx.note.create({data});
      if (projectId) await tx.entityLink.create({data:{sourceType:"note",sourceId:note.id,targetType:"project",targetId:projectId}});
      return note;
    });
  }

  @Get(":id/afterwords")
  async afterwords(@Param("id", ParseIntPipe) id: number) {
    const links = await this.db.entityLink.findMany({
      where: { sourceType: "note", sourceId: id, targetType: "note", relation: "report_afterword" },
      select: { targetId: true },
    });
    return this.db.note.findMany({
      where: { id: { in: links.map(link => link.targetId) }, reportKey: { startsWith: "afterword/" } },
      select: { id: true, title: true, createdAt: true },
      orderBy: { id: "desc" },
    });
  }

  @Post(":id/afterwords")
  addAfterword(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(Afterword)) input: z.infer<typeof Afterword>) {
    return this.db.$transaction(async tx => {
      const source = await tx.note.findUniqueOrThrow({ where: { id } });
      if (!source.reportKey || source.reportKey.startsWith("quarter-review/") || source.reportKey.startsWith("trial-result/") || source.reportKey.startsWith("trial/") || source.reportKey.startsWith("learning-step/") || source.reportKey.startsWith("learning-ref/") || source.reportKey.startsWith("learning/") || source.reportKey.startsWith("commitment/") || source.reportKey.startsWith("week-decision/") || source.reportKey.startsWith("afterword/") ||
          source.updatedAt.toISOString() !== input.expectedUpdatedAt)
        throw new ConflictException("归档已变化，请核对最新正文后再保存后记");
      const digest = createHash("sha256").update(JSON.stringify([source.reportKey, input.expectedUpdatedAt, input.text])).digest("hex");
      const reportKey = "afterword/" + digest;
      const existing = await tx.note.findUnique({ where: { reportKey }, select: { id: true } });
      if (existing) return existing;
      const date = localDay();
      const note = await tx.note.create({
        data: {
          title: (date + " · " + source.title + " · 后记").slice(0, 200),
          body: ["## 后记 · " + date, input.text, "---", "## 批注时的归档原文", source.body].join("\n\n"),
          reportKey, tags: "复盘后记", inbox: false,
        }, select: { id: true },
      });
      await tx.entityLink.create({ data: {
        sourceType: "note", sourceId: id, targetType: "note", targetId: note.id, relation: "report_afterword",
      } });
      return note;
    });
  }

  @Patch(":id")
  async update(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(UpdateNote)) dto: z.infer<typeof UpdateNote>) {
    const { expectedUpdatedAt, ...data } = dto;
    return this.db.$transaction(async tx => {
      if (data.body !== undefined) {
        const original = await tx.note.findUniqueOrThrow({ where: { id }, select: { reportKey: true, body: true } });
        if (original.reportKey && original.body !== data.body) throw new ConflictException("归档与后记正文只读");
      }
      if((data.body!==undefined||data.title!==undefined) && await tx.entityLink.findFirst({where:{targetType:"note",targetId:id,relation:{in:["outcome_plan","outcome_confirm"]}}}))
        throw new ConflictException("原始标准和确认记录只读，请在 OKR 中追加记录");
      const result = await tx.note.updateMany({
        where: {id, updatedAt: expectedUpdatedAt ? new Date(expectedUpdatedAt) : undefined}, data,
      });
      if (!result.count) throw new ConflictException("原笔记已变更，请先复制草稿，再重新打开核对");
      return tx.note.findUniqueOrThrow({where:{id}});
    });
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
    return recycle(this.db,"note",id);
  }

  /** 近 7 天新增笔记数（周报用） */
  @Get("stats/recent")
  async recentCount() {
    const since = new Date(Date.now() - 7 * DAY_MS);
    return { weekCount: await this.db.note.count({ where: { createdAt: { gte: since } } }) };
  }
}

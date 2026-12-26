import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseIntPipe, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";

const ENTITY_TYPES = ["project", "task", "goal", "note", "contact"] as const;
type EntityType = (typeof ENTITY_TYPES)[number];
const LinkDto = z.object({
  sourceType: z.enum(ENTITY_TYPES),
  sourceId: z.number().int().positive(),
  targetType: z.enum(ENTITY_TYPES),
  targetId: z.number().int().positive(),
  relation: z.enum(["related", "blocks"]).default("related"),
});

function route(type: EntityType, id: number): string {
  switch (type) {
    case "project": return `/projects/${id}`;
    case "task": return `/tasks?focusTask=${id}`;
    case "goal": return `/goals?focus=${id}`;
    case "note": return `/notes?note=${id}`;
    case "contact": return `/contacts?contact=${id}`;
  }
}

@Controller("links")
export class LinksController {
  constructor(private readonly db: PrismaService) {}

  private async entity(type: EntityType, id: number): Promise<{ title: string; subtitle: string | null; route: string } | null> {
    let row: { title?: string; name?: string; status?: string; stage?: string; doneAt?: Date | null; relation?: string; project?: { name: string } | null; tags?: string | null } | null = null;
    switch (type) {
      case "project": row = await this.db.project.findUnique({ where: { id }, select: { name: true, status: true } }); break;
      case "task": row = await this.db.task.findUnique({ where: { id }, select: { title: true, stage: true, doneAt: true, project: { select: { name: true } } } }) as typeof row; break;
      case "goal": row = await this.db.goal.findUnique({ where: { id }, select: { title: true, stage: true } }); break;
      case "note": row = await this.db.note.findUnique({ where: { id }, select: { title: true, tags: true } }); break;
      case "contact": row = await this.db.contact.findUnique({ where: { id }, select: { name: true, relation: true } }); break;
    }
    if (!row) return null;
    const title = row.title ?? row.name ?? "";
    const subtitle = type === "task" ? (row.project?.name ?? (row.doneAt ? "已完成" : row.stage === "doing" ? "进行中" : "待办"))
      : type === "project" ? row.status ?? null
      : type === "goal" ? row.stage ?? null
      : type === "contact" ? row.relation ?? null
      : type === "note" ? row.tags ?? null : null;
    return { title, subtitle, route: route(type, id) };
  }

  @Get()
  async list(@Query("type") typeRaw?: string, @Query("id") idRaw?: string) {
    if (!ENTITY_TYPES.includes(typeRaw as EntityType) || !idRaw || !/^\d+$/.test(idRaw)) {
      throw new BadRequestException("需要有效的 type 与 id");
    }
    const type = typeRaw as EntityType;
    const id = Number(idRaw);
    const rows = await this.db.entityLink.findMany({
      where: { OR: [{ sourceType: type, sourceId: id }, { targetType: type, targetId: id }] },
      orderBy: { createdAt: "desc" },
    });
    const hydrated = await Promise.all(rows.map(async (row) => {
      const outgoing = row.sourceType === type && row.sourceId === id;
      const otherType = (outgoing ? row.targetType : row.sourceType) as EntityType;
      if (!ENTITY_TYPES.includes(otherType)) return null;
      const otherId = outgoing ? row.targetId : row.sourceId;
      const other = await this.entity(otherType, otherId);
      if (!other) return null;
      return {
        id: row.id,
        type: otherType,
        entityId: otherId,
        title: other.title,
        subtitle: other.subtitle,
        route: other.route,
        relation: row.relation,
        direction: outgoing ? "outgoing" : "incoming",
      };
    }));
    return hydrated.filter((row): row is NonNullable<typeof row> => row != null);
  }

  @Get("options/:type")
  async options(@Param("type") typeRaw: string) {
    if (!ENTITY_TYPES.includes(typeRaw as EntityType)) throw new BadRequestException("不支持的关联类型");
    const type = typeRaw as EntityType;
    switch (type) {
      case "project": return (await this.db.project.findMany({ orderBy: { name: "asc" }, take: 500 })).map((row) => ({ id: row.id, title: row.name, subtitle: row.status, route: route(type, row.id) }));
      case "task": return (await this.db.task.findMany({ orderBy: [{ doneAt: "asc" }, { updatedAt: "desc" }], take: 500, include: { project: { select: { name: true } } } })).map((row) => ({ id: row.id, title: row.title, subtitle: row.project?.name ?? (row.doneAt ? "已完成" : row.stage === "doing" ? "进行中" : "待办"), route: route(type, row.id) }));
      case "goal": return (await this.db.goal.findMany({ orderBy: { title: "asc" }, take: 500 })).map((row) => ({ id: row.id, title: row.title, subtitle: row.stage, route: route(type, row.id) }));
      case "note": return (await this.db.note.findMany({ orderBy: { updatedAt: "desc" }, take: 500 })).map((row) => ({ id: row.id, title: row.title, subtitle: row.tags, route: route(type, row.id) }));
      case "contact": return (await this.db.contact.findMany({ orderBy: { name: "asc" }, take: 500 })).map((row) => ({ id: row.id, title: row.name, subtitle: row.relation, route: route(type, row.id) }));
    }
  }

  @Post()
  async create(@Body(new ZodPipe(LinkDto)) dto: z.infer<typeof LinkDto>) {
    if (dto.sourceType === dto.targetType && dto.sourceId === dto.targetId) throw new BadRequestException("不能关联到自身");
    if (dto.relation === "blocks" && (dto.sourceType !== "task" || dto.targetType !== "task")) {
      throw new BadRequestException("阻塞关系只适用于任务之间");
    }
    if (!(await this.entity(dto.sourceType, dto.sourceId))) throw new NotFoundException("来源记录不存在");
    if (!(await this.entity(dto.targetType, dto.targetId))) throw new NotFoundException("目标记录不存在");

    let { sourceType, sourceId, targetType, targetId } = dto;
    if (dto.relation === "related" && `${sourceType}:${sourceId}` > `${targetType}:${targetId}`) {
      [sourceType, targetType] = [targetType, sourceType];
      [sourceId, targetId] = [targetId, sourceId];
    }
    if (dto.relation === "blocks") {
      const chain = await this.db.entityLink.findMany({ where: { relation: "blocks", sourceType: "task" }, select: { sourceId: true, targetId: true } });
      const edges = new Map<number, number[]>();
      for (const edge of chain) edges.set(edge.sourceId, [...(edges.get(edge.sourceId) ?? []), edge.targetId]);
      const stack = [targetId];
      const seen = new Set<number>();
      while (stack.length) {
        const current = stack.pop()!;
        if (current === sourceId) throw new BadRequestException("任务阻塞关系不能形成循环");
        if (seen.has(current)) continue;
        seen.add(current);
        stack.push(...(edges.get(current) ?? []));
      }
    }
    const existing = await this.db.entityLink.findFirst({ where: { sourceType, sourceId, targetType, targetId, relation: dto.relation } });
    if (existing) return existing;
    return this.db.entityLink.create({ data: { sourceType, sourceId, targetType, targetId, relation: dto.relation } });
  }

  @Delete(":id")
  remove(@Param("id", ParseIntPipe) id: number) {
    return this.db.entityLink.delete({ where: { id } }).then(() => ({ ok: true }));
  }
}

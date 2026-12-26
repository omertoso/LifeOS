import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseIntPipe, Patch, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { calendarRange, timeFields, validateSlot } from "../../common/calendar";
import { isRealDay, localDay } from "@lifeos/shared";
import { TASK_PRIORITIES } from "@lifeos/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";
import { TASK_INCLUDE, findTaskView, shapeTask as shape } from "./task-view";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式应为 YYYY-MM-DD").refine(isRealDay, "日期不存在");

const CreateTask = z.object({
  ...timeFields,
  title: z.string().trim().min(1, "标题不能为空").max(200),
  notes: z.string().max(2000).nullish(),
  priority: z.enum(TASK_PRIORITIES).default("normal"),
  tag: z.string().trim().max(20).nullish(),
  dueDay: Day.nullish(),
  projectId: z.number().int().positive().nullish(),
  milestoneId: z.number().int().positive().nullish(),
  parentId: z.number().int().positive().nullish(),
  stage: z.enum(["todo", "doing"]).default("todo"),
});

const UpdateTask = z.object({
  ...timeFields,
  title: z.string().trim().min(1).max(200).optional(),
  notes: z.string().max(2000).nullish(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  tag: z.string().trim().max(20).nullish(),
  dueDay: Day.nullish(),
  projectId: z.number().int().positive().nullish(),
  milestoneId: z.number().int().positive().nullish(),
  parentId: z.number().int().positive().nullish(),
  stage: z.enum(["todo", "doing"]).optional(),
});

const BulkUpdateTask = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(200),
  stage: z.enum(["todo", "doing"]).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  done: z.boolean().optional(),
}).refine((value) => value.stage !== undefined || value.priority !== undefined || value.done !== undefined, "至少选择一项批量修改");

const PRIORITY_RANK: Record<string, number> = { high: 0, normal: 1, low: 2 };

/** 字符串优先级在 SQLite 里是字典序（normal < high），按业务秩排 */
function byPriority(a: { priority: string }, b: { priority: string }): number {
  return (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
}

/** 任务树的最大层数（顶层任务算第 1 层）。个人工作台不需要无限深。 */
const MAX_DEPTH = 6;

@Controller("tasks")
export class TasksController {
  constructor(private readonly db: PrismaService) {}

  /**
   * view=open 未完成 / done 已完成 / all 全部；projectId / milestoneId 可筛选。
   * 顶层与子任务都返回（带 parentId），前端自行组树。
   */
  @Get()
  async list(
    @Query("view") view?: string,
    @Query("tag") tag?: string,
    @Query("projectId") projectId?: string,
    @Query("milestoneId") milestoneId?: string,
    @Query("order") order?: string,
  ) {
    const where = {
      ...(view === "open" ? { doneAt: null } : {}),
      ...(view === "done" ? { NOT: { doneAt: null } } : {}),
      ...(tag ? { tag } : {}),
      ...(projectId === "none" ? { projectId: null } : projectId ? { projectId: Number(projectId) } : {}),
      ...(milestoneId ? { milestoneId: Number(milestoneId) } : {}),
    };
    // 先排序再截取，保证最早创建的工作项也能被找到。
    const direction = order?.endsWith("Asc") ? "asc" : "desc";
    const explicit = order === "dueAsc" || order === "dueDesc" || order === "createdAsc"
      || order === "createdDesc" || order === "updatedAsc" || order === "updatedDesc";
    const rows = await this.db.task.findMany({
      where,
      orderBy: !explicit ? [{ doneAt: "asc" }, { createdAt: "desc" }]
        : order.startsWith("due") ? [{ dueDay: { sort: direction, nulls: "last" } }, { createdAt: "desc" }, { id: "desc" }]
        : order.startsWith("updated") ? [{ updatedAt: direction }, { id: direction }]
        : [{ createdAt: direction }, { id: direction }],
      include: TASK_INCLUDE,
      take: 1000,
    });
    if (explicit) return rows.map(shape);
    return rows.sort((a, b) => {
      const doneDiff = Number(Boolean(a.doneAt)) - Number(Boolean(b.doneAt));
      return doneDiff || byPriority(a, b) || b.createdAt.getTime() - a.createdAt.getTime();
    }).map(shape);
  }

  @Post()
  async create(@Body(new ZodPipe(CreateTask)) dto: z.infer<typeof CreateTask>) {
    validateSlot(dto.dueDay, dto);
    const placement = await this.resolvePlacement(dto);
    const created = await this.db.task.create({
      data: {
        title: dto.title,
        notes: dto.notes,
        priority: dto.priority,
        tag: dto.tag,
        dueDay: dto.dueDay,
        startMinute: dto.startMinute,
        endMinute: dto.endMinute,
        stage: dto.stage,
        ...placement,
      },
      include: TASK_INCLUDE,
    });
    return shape(created);
  }

  @Get("calendar")
  async calendar(@Query("month") month?: string, @Query("from") from?: string, @Query("to") to?: string) {
    const bounds = calendarRange(month, from, to);
    const today = localDay();
    const [tasks, overdueOpen] = await Promise.all([
      this.db.task.findMany({
        where: { dueDay: { gte: bounds.start, lte: bounds.end } },
        orderBy: [{ dueDay: "asc" }, { startMinute: "asc" }, { createdAt: "desc" }],
        include: { project: { select: { id: true, name: true } } },
      }),
      this.db.task.findMany({
        where: { dueDay: { lt: today }, doneAt: null },
        orderBy: { dueDay: "asc" },
        select: { id: true, title: true, dueDay: true },
      }),
    ]);
    return { month: bounds.start.slice(0, 7), today, bounds, tasks, overdueOpen };
  }

  /** 逾期任务一键顺延到指定日（默认今天），只动未完成的 */
  @Post("postpone-overdue")
  async postponeOverdue(@Body(new ZodPipe(z.object({ toDay: Day.optional() }))) dto: { toDay?: string }) {
    const toDay = dto.toDay ?? localDay();
    const res = await this.db.task.updateMany({
      where: { doneAt: null, dueDay: { lt: toDay, not: null } },
      data: { dueDay: toDay },
    });
    return { moved: res.count, toDay };
  }

  /** 项目/任务列表批量推进：限制数量，防止误选整库数据。 */
  @Post("bulk-update")
  async bulkUpdate(@Body(new ZodPipe(BulkUpdateTask)) dto: z.infer<typeof BulkUpdateTask>) {
    const ids = [...new Set(dto.ids)];
    const data = {
      ...(dto.stage ? { stage: dto.stage } : {}),
      ...(dto.priority ? { priority: dto.priority } : {}),
      ...(dto.done !== undefined ? { doneAt: dto.done ? new Date() : null } : {}),
    };
    const updated = await this.db.task.updateMany({ where: { id: { in: ids } }, data });
    return { updated: updated.count };
  }

  @Patch(":id")
  async update(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(UpdateTask)) dto: z.infer<typeof UpdateTask>) {
    const current = await this.db.task.findUnique({ where: { id } });
    if (!current) throw new NotFoundException("任务不存在");

    const { projectId, milestoneId, parentId, ...fields } = dto;

    // 仅改期时保留时段，撤销日期时一并移除时段。
    if (fields.dueDay === null && fields.startMinute == null && fields.endMinute == null) {
      fields.startMinute = fields.endMinute = null;
    }
    const next = { ...current, ...fields };
    validateSlot(next.dueDay, next);

    // 归属是否变化：三项里任何一项被显式传入就重新解析
    const placementChanged = projectId !== undefined || milestoneId !== undefined || parentId !== undefined;
    let placement: { projectId: number | null; milestoneId: number | null; parentId: number | null } | null = null;
    if (placementChanged) {
      placement = await this.resolvePlacement(
        {
          projectId: projectId !== undefined ? projectId : current.projectId,
          // 换了项目却没说里程碑怎么处理 → 自动摘掉原来那个（它不属于新项目）
          milestoneId: milestoneId !== undefined ? milestoneId : projectId !== undefined ? null : current.milestoneId,
          parentId: parentId !== undefined ? parentId : current.parentId,
        },
        id,
      );
    }

    const updated = await this.db.task.update({
      where: { id },
      data: { ...fields, ...(placement ?? {}) },
      include: TASK_INCLUDE,
    });

    // 父任务的归属变了，子孙任务跟着走，保证整棵树始终在同一个项目/里程碑下
    if (placement && (placement.projectId !== current.projectId || placement.milestoneId !== current.milestoneId)) {
      await this.syncDescendants(id, placement.projectId, placement.milestoneId);
      return await findTaskView(this.db, id);
    }
    return shape(updated);
  }

  /** 勾选完成 / 撤回重开 */
  @Post(":id/toggle")
  async toggle(@Param("id", ParseIntPipe) id: number) {
    const task = await this.db.task.findUniqueOrThrow({ where: { id } });
    const updated = await this.db.task.update({
      where: { id },
      data: { doneAt: task.doneAt ? null : new Date() },
    });
    return { id: updated.id, doneAt: updated.doneAt };
  }

  @Delete(":id")
  async remove(@Param("id", ParseIntPipe) id: number) {
    await this.db.entityLink.deleteMany({ where: { OR: [{ sourceType: "task", sourceId: id }, { targetType: "task", targetId: id }] } });
    await this.db.task.delete({ where: { id } }); // 子任务的 parentId 置空，降级为顶层任务
    return { ok: true };
  }

  /** 标签汇总（前端筛选下拉用） */
  @Get("tags")
  async tags() {
    const rows = await this.db.task.findMany({
      where: { tag: { not: null } },
      distinct: ["tag"],
      select: { tag: true },
    });
    return rows.map((r) => r.tag).filter((t): t is string => Boolean(t));
  }

  /** 单条任务（编辑时取最新值）。静态路径 calendar / tags / postpone-overdue 都排在它前面，不会被当成 id */
  @Get(":id")
  async one(@Param("id", ParseIntPipe) id: number) {
    const row = await findTaskView(this.db, id);
    if (!row) throw new NotFoundException("任务不存在");
    return row;
  }

  /**
   * 解析任务归属（项目 / 里程碑 / 上级任务）。规则：
   * - 挂了上级任务：项目与里程碑一律继承父任务，调用方给的 projectId/milestoneId 不作数；
   * - 只挂里程碑：里程碑属于哪个项目，任务就属于哪个项目（显式传了不一致的项目 → 报错）；
   * - 都没挂：按传入的 projectId 走，可以是散落在收集箱里的无归属任务。
   * existingId 用于改动已有任务时防环与限深。
   */
  private async resolvePlacement(
    input: { projectId?: number | null; milestoneId?: number | null; parentId?: number | null },
    existingId?: number,
  ): Promise<{ projectId: number | null; milestoneId: number | null; parentId: number | null }> {
    if (input.parentId != null) {
      const parent = await this.db.task.findUnique({
        where: { id: input.parentId },
        select: { id: true, projectId: true, milestoneId: true, parentId: true },
      });
      if (!parent) throw new NotFoundException("上级任务不存在");

      if (existingId == null) {
        let depth = 2;
        let cursor = parent.parentId;
        while (cursor != null) {
          if (++depth > MAX_DEPTH) throw new BadRequestException(`任务层级最多 ${MAX_DEPTH} 层`);
          const ancestor = await this.db.task.findUniqueOrThrow({ where: { id: cursor }, select: { parentId: true } });
          cursor = ancestor.parentId;
        }
      } else {
        const all = await this.db.task.findMany({ select: { id: true, parentId: true } });
        const parentOf = new Map(all.map((t) => [t.id, t.parentId]));
        // 向上走：撞到自己就是成环
        for (let cur: number | null = parent.id; cur != null; cur = parentOf.get(cur) ?? null) {
          if (cur === existingId) throw new BadRequestException("不能把任务挂到它自己的子任务下面");
        }
        const depthOf = (start: number): number => {
          let d = 1;
          for (let cur = parentOf.get(start) ?? null; cur != null; cur = parentOf.get(cur) ?? null) d++;
          return d;
        };
        // 被移动任务自身的子树深度
        const childrenOf = new Map<number, number[]>();
        for (const t of all) {
          if (t.parentId == null) continue;
          const arr = childrenOf.get(t.parentId) ?? [];
          arr.push(t.id);
          childrenOf.set(t.parentId, arr);
        }
        const subtreeDepth = (root: number): number => {
          const kids = childrenOf.get(root) ?? [];
          return 1 + (kids.length ? Math.max(...kids.map(subtreeDepth)) : 0);
        };
        const own = existingId != null ? subtreeDepth(existingId) : 1;
        if (depthOf(parent.id) + own > MAX_DEPTH) {
          throw new BadRequestException(`任务层级最多 ${MAX_DEPTH} 层`);
        }
      }
      return { parentId: parent.id, projectId: parent.projectId, milestoneId: parent.milestoneId };
    }

    if (input.milestoneId != null) {
      const milestone = await this.db.milestone.findUnique({ where: { id: input.milestoneId } });
      if (!milestone) throw new NotFoundException("里程碑不存在");
      if (input.projectId != null && input.projectId !== milestone.projectId) {
        throw new BadRequestException("这个里程碑不属于所选项目");
      }
      return { parentId: null, projectId: milestone.projectId, milestoneId: milestone.id };
    }

    return { parentId: null, projectId: input.projectId ?? null, milestoneId: null };
  }

  /** 把某任务的全部子孙同步到指定的项目 / 里程碑 */
  private async syncDescendants(rootId: number, projectId: number | null, milestoneId: number | null): Promise<void> {
    const all = await this.db.task.findMany({ where: { parentId: { not: null } }, select: { id: true, parentId: true } });
    const childrenOf = new Map<number, number[]>();
    for (const t of all) {
      const arr = childrenOf.get(t.parentId as number) ?? [];
      arr.push(t.id);
      childrenOf.set(t.parentId as number, arr);
    }
    const ids: number[] = [];
    const walk = (id: number) => {
      for (const child of childrenOf.get(id) ?? []) {
        ids.push(child);
        walk(child);
      }
    };
    walk(rootId);
    if (ids.length) {
      await this.db.task.updateMany({ where: { id: { in: ids } }, data: { projectId, milestoneId } });
    }
  }
}

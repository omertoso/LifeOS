import { Body, Controller, Delete, Get, NotFoundException, Param, ParseIntPipe, Patch, Post } from "@nestjs/common";
import { isRealDay } from "@lifeos/shared";
import { z } from "zod";
import { ZodPipe } from "../../common/zod.pipe";
import { PrismaService } from "../../prisma/prisma.service";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isRealDay, "日期不存在");
const CatchUp = z.enum(["all", "latest", "skip"]);
const CreateRule = z.object({
  title: z.string().trim().min(1, "任务标题不能为空").max(200),
  notes: z.string().trim().max(2000).nullish(),
  priority: z.enum(["low", "normal", "high"]).default("normal"),
  tag: z.string().trim().max(20).nullish(),
  projectId: z.number().int().positive().nullish(),
  milestoneId: z.number().int().positive().nullish(),
  cadence: z.enum(["daily", "weekly", "monthly"]).default("weekly"),
  interval: z.number().int().min(1).max(365).default(1),
  nextDay: Day,
  catchUp: CatchUp.default("all"),
});
const UpdateRule = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  notes: z.string().trim().max(2000).nullish(),
  priority: z.enum(["low", "normal", "high"]).optional(),
  tag: z.string().trim().max(20).nullish(),
  projectId: z.number().int().positive().nullish(),
  milestoneId: z.number().int().positive().nullish(),
  cadence: z.enum(["daily", "weekly", "monthly"]).optional(),
  interval: z.number().int().min(1).max(365).optional(),
  nextDay: Day.optional(),
  catchUp: CatchUp.optional(),
  active: z.boolean().optional(),
});

@Controller("task-recurrences")
export class TaskRecurrencesController {
  constructor(private readonly db: PrismaService) {}

  private async validatePlacement(projectId: number | null, milestoneId: number | null) {
    if (milestoneId == null) return;
    const milestone = await this.db.milestone.findUnique({ where: { id: milestoneId }, select: { projectId: true } });
    if (!milestone || projectId == null || milestone.projectId !== projectId) {
      throw new NotFoundException("重复任务的里程碑必须属于所选项目");
    }
  }

  @Get()
  list() {
    return this.db.taskRecurrence.findMany({
      include: { project: { select: { id: true, name: true } }, milestone: { select: { id: true, title: true } } },
      orderBy: [{ active: "desc" }, { nextDay: "asc" }, { id: "desc" }],
    });
  }

  @Post()
  async create(@Body(new ZodPipe(CreateRule)) dto: z.infer<typeof CreateRule>) {
    const [year, month, day] = dto.nextDay.split("-").map(Number) as [number, number, number];
    const projectId = dto.projectId ?? null;
    const milestoneId = dto.milestoneId ?? null;
    await this.validatePlacement(projectId, milestoneId);
    return this.db.taskRecurrence.create({
      data: { ...dto, projectId, milestoneId, anchorDay: day },
      include: { project: { select: { id: true, name: true } }, milestone: { select: { id: true, title: true } } },
    });
  }

  @Patch(":id")
  async update(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(UpdateRule)) dto: z.infer<typeof UpdateRule>) {
    const current = await this.db.taskRecurrence.findUnique({ where: { id } });
    if (!current) throw new NotFoundException("重复任务不存在");
    const projectId = dto.projectId !== undefined ? dto.projectId : current.projectId;
    const milestoneId = dto.milestoneId !== undefined ? dto.milestoneId : current.milestoneId;
    await this.validatePlacement(projectId, milestoneId);
    const anchorDay = dto.nextDay ? Number(dto.nextDay.slice(8, 10)) : undefined;
    return this.db.taskRecurrence.update({
      where: { id },
      data: { ...dto, ...(dto.nextDay ? { anchorDay } : {}) },
      include: { project: { select: { id: true, name: true } }, milestone: { select: { id: true, title: true } } },
    });
  }

  @Delete(":id")
  async remove(@Param("id", ParseIntPipe) id: number) {
    await this.db.taskRecurrence.delete({ where: { id } });
    return { ok: true };
  }
}

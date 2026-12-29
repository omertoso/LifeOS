import { commitmentIndex, commitment, commitments, addCommitment } from "./commitments";
import { nextTaskLink } from "../projects/next-task";
import { goalReached, isRealDay, quantizeGoalValue } from "@lifeos/shared";
import {addRecord,define,definition,history,isOutcome,outcomeIds,record} from "./outcomes";
import {recycle} from "../backup/recycle";
import { BadRequestException, ConflictException, Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { GOAL_STATUSES } from "@lifeos/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";

const CreateGoal = z.object({
  outcome:definition.optional(),
  kickoff: z.object({
    name: z.string().trim().max(120).optional(),
    step: z.string().trim().min(1,"请填写第一步").max(200),
  }).optional(),
  projectId: z.number().int().positive().optional(),
  objective: z.string().trim().min(1).max(120).nullish(),
  title: z.string().trim().min(1, "标题不能为空").max(120),
  why: z.string().trim().max(500).optional(),
  targetValue: z.number().min(0).max(100_000_000).default(100),
  baseline: z.number().min(0).max(100_000_000).nullish(),
  precision: z.number().int().min(0).max(3).default(0),
  unit: z.string().trim().max(10).optional(),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isRealDay,"日期不存在").optional(),
});

const UpdateGoal = z.object({
  objective: z.string().trim().min(1).max(120).nullish(),
  title: z.string().trim().min(1).max(120).optional(),
  why: z.string().trim().max(500).nullish(),
  targetValue: z.number().min(0).max(100_000_000).optional(),
  progressValue: z.number().min(0).optional(),
  baseline: z.number().min(0).max(100_000_000).nullish(),
  precision: z.number().int().min(0).max(3).optional(),
  unit: z.string().trim().max(10).nullish(),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isRealDay,"日期不存在").nullish(),
  stage: z.enum(GOAL_STATUSES).optional(),
});

const RenameObjective = z.object({
  from: z.string().trim().min(1).max(120),
  to: z.string().trim().min(1).max(120),
  period: z.string().regex(/^\d{4}-Q[1-4]$/).nullable(),
  expectedIds: z.array(z.number().int().positive()).min(1),
});

function validateMeasurement(target: number, precision: number, baseline?: number | null, current?: number) {
  if (baseline == null ? target <= 0 : baseline <= target) {
    throw new BadRequestException(baseline == null ? "目标值必须大于零" : "下降型目标的基线必须大于目标值");
  }
  for (const value of [target, baseline, current]) {
    if (value != null && Math.abs(quantizeGoalValue(value, precision) - value) > 1e-8) {
      throw new BadRequestException(`数值最多保留 ${precision} 位小数`);
    }
  }
}

@Controller("goals")
export class GoalsController {
  constructor(private readonly db: PrismaService) {}

  /** 全部目标：进行中 → 已达成 → 已搁置 */
  @Get()
  async list() {
    const [goals,manual]=await Promise.all([this.db.goal.findMany({
      orderBy: [{ stage: "asc" }, { doneAt: "desc" }, { id: "desc" }],
      include: { progressHistory: { orderBy: { createdAt: "desc" }, take: 5 } },
    }),outcomeIds(this.db)]);
    return goals.map(goal=>({...goal,requiresEvidence:manual.has(goal.id)}));
  }

  @Post("objectives/rename")
  renameObjective(@Body(new ZodPipe(RenameObjective)) input: z.infer<typeof RenameObjective>) {
    const { from, to, period, expectedIds } = input;
    const year = period?.slice(0, 4);
    const quarter = Number(period?.at(-1));
    const month = (n: number) => String(n).padStart(2, "0");
    const deadline = period
      ? { gte: `${year}-${month(quarter * 3 - 2)}-01`, lte: `${year}-${month(quarter * 3)}-31` }
      : null;
    return this.db.$transaction(async tx => {
      const current = await tx.goal.findMany({ where: { deadline, objective: from }, select: { id: true } });
      const expected = new Set(expectedIds);
      if (current.length !== expected.size || current.some(g => !expected.has(g.id))) {
        throw new ConflictException("这组关键结果已变化，请刷新后重试");
      }
      if (to !== from && await tx.goal.count({ where: { deadline, objective: to } })) {
        throw new ConflictException("同一周期已存在这个目标名称");
      }
      return tx.goal.updateMany({ where: { id: { in: current.map(g => g.id) } }, data: { objective: to } });
    });
  }

  @Get(":id/progress")
  async progress(@Param("id", ParseIntPipe) id: number, @Query("page") pageText?: string,
    @Query("from") from?: string, @Query("to") to?: string) {
    if ((from && !isRealDay(from)) || (to && !isRealDay(to)) || (from && to && from > to)) {
      throw new BadRequestException("请选择有效的进度记录起止日期");
    }
    if (pageText !== undefined && !/^[1-9]\d{0,7}$/.test(pageText)) throw new BadRequestException("页码无效");
    const size = 10;
    const where = {
      goalId: id,
      createdAt: {
        ...(from ? { gte: new Date(from + "T00:00:00") } : {}),
        ...(to ? { lte: new Date(to + "T23:59:59.999") } : {}),
      },
    };
    return this.db.$transaction(async tx => {
      await tx.goal.findUniqueOrThrow({ where: { id }, select: { id: true } });
      const summary = await tx.goalProgress.aggregate({ where, _sum: { delta: true }, _count: { _all: true } });
      const total = summary._count._all;
      const page = Math.min(Number(pageText ?? 1), Math.max(1, Math.ceil(total / size)));
      const items = await tx.goalProgress.findMany({
        where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: size, skip: (page - 1) * size,
      });
      return { items, total, page, size, net: quantizeGoalValue(summary._sum.delta ?? 0, 3) };
    });
  }
  @Get("commitments")
  quarterlyIndex() {
    return this.db.$transaction(tx => commitmentIndex(tx));
  }

  @Get(":id/commitments")
  quarterly(@Param("id", ParseIntPipe) id:number) {
    return this.db.$transaction(tx=>commitments(tx,id));
  }

  @Post(":id/commitments")
  commitQuarter(@Param("id", ParseIntPipe) id:number, @Body(new ZodPipe(commitment)) input:z.infer<typeof commitment>) {
    return this.db.$transaction(tx=>addCommitment(tx,id,input));
  }

  @Get(":id/outcome")
  details(@Param("id",ParseIntPipe) id:number){
    return history(this.db,id);
  }

  @Post(":id/outcome")
  add(@Param("id",ParseIntPipe) id:number,@Body(new ZodPipe(record)) dto:z.infer<typeof record>){
    return this.db.$transaction(tx=>addRecord(tx,id,dto));
  }

  @Post()
  create(@Body(new ZodPipe(CreateGoal)) dto: z.infer<typeof CreateGoal>) {
    const {projectId: existing, outcome, kickoff, ...data} = dto;
    if (existing && kickoff) throw new ConflictException("请选择已有项目或新建项目");
    if (!outcome) validateMeasurement(data.targetValue, data.precision, data.baseline);
    return this.db.$transaction(async tx => {
      let projectId = existing;
      if (existing) await tx.project.findUniqueOrThrow({where:{id:existing}});
      if (kickoff) {
        const project = await tx.project.create({data:{name:kickoff.name || data.title}});
        projectId = project.id;
        const task = await tx.task.create({data:{title:kickoff.step,projectId}});
        await tx.entityLink.create({data:{...nextTaskLink,sourceId:projectId,targetId:task.id}});
      }
      const goal = await tx.goal.create({ data: outcome
        ? { ...data, targetValue: 1, unit: null, baseline: null, precision: 0 }
        : { ...data, progressValue: data.baseline ?? 0 } });
      if(outcome)await define(tx,goal,outcome,projectId);
      if (projectId) await tx.entityLink.create({data:{sourceType:"goal",sourceId:goal.id,targetType:"project",targetId:projectId}});
      return goal;
    });
  }

  @Patch(":id")
  async update(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(UpdateGoal)) dto: z.infer<typeof UpdateGoal>) {
    return this.db.$transaction(async tx => {
      const current = await tx.goal.findUniqueOrThrow({ where: { id } });
      const manual=await isOutcome(tx,id);
      if(manual && (dto.stage==="done" || dto.progressValue!==undefined || dto.baseline != null ||
        (dto.precision ?? 0) !== 0 || (dto.targetValue!==undefined && dto.targetValue!==current.targetValue)))
        throw new ConflictException("请对照标准和证据确认达成");
      const target = dto.targetValue ?? current.targetValue;
      const precision = dto.precision ?? current.precision;
      const baseline = dto.baseline === undefined ? current.baseline : dto.baseline;
      const starting = baseline != null && current.baseline == null && current.progressValue === 0 &&
        !(await tx.goalProgress.count({ where: { goalId: id } }));
      const value = manual && dto.stage === "active" ? 0 : dto.progressValue ?? (starting ? baseline! : current.progressValue);
      validateMeasurement(target, precision, baseline, value);
      const changed = value !== current.progressValue || target !== current.targetValue || baseline !== current.baseline;
      const stage = dto.stage ?? (changed && current.stage !== "archived"
        ? (goalReached(value, target, baseline) ? "done" : "active") : current.stage);
      const result = await tx.goal.update({
        where: { id }, data: { ...dto, progressValue:value,stage, doneAt: stage === "done" ? current.doneAt ?? new Date() : null },
      });
      if (!starting && value !== current.progressValue) {
        await tx.goalProgress.create({
          data: { goalId: id, delta: quantizeGoalValue(value - current.progressValue, Math.max(precision, current.precision)), valueAfter: value, source: "manual" },
        });
      }
      return result;
    });
  }

  /** 进度 ±delta；达到目标自动转 done，回落则恢复 active */
  @Post(":id/bump")
  async bump(
    @Param("id", ParseIntPipe) id: number,
    @Body(new ZodPipe(z.object({ delta: z.number().min(-1_000_000).max(1_000_000) }))) body: { delta: number },
  ) {
    return this.db.$transaction(async tx => {
      const goal = await tx.goal.findUniqueOrThrow({ where: { id } });
      if(await isOutcome(tx,id))throw new ConflictException("此目标需凭证据确认");
      if (goal.stage === "archived") return goal;
      if (Math.abs(quantizeGoalValue(body.delta, goal.precision) - body.delta) > 1e-8) {
        throw new BadRequestException(`该目标最多保留 ${goal.precision} 位小数`);
      }
      const current = Math.max(0, quantizeGoalValue(goal.progressValue + body.delta, goal.precision));
      const reached = goalReached(current, goal.targetValue, goal.baseline);
      const updated = await tx.goal.update({
        where: { id },
        data: {
          progressValue: current,
          stage: reached ? "done" : "active",
          doneAt: reached ? (goal.doneAt ?? new Date()) : null,
        },
      });
      if (current !== goal.progressValue) {
        await tx.goalProgress.create({ data: { goalId: id, delta: quantizeGoalValue(current - goal.progressValue, goal.precision), valueAfter: current } });
      }
      return updated;
    });
  }

  @Delete(":id")
  async remove(@Param("id", ParseIntPipe) id: number) {
    return recycle(this.db,"goal",id);
  }
}

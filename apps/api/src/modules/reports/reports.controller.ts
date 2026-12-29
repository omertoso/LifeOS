import {annualAreas} from "./annual-areas";
import {annualDecisions} from "./annual-decisions";
import {reflectQuarter,reflectionInput} from "./quarter-evidence";
import {dateReview} from "../tasks/date-changes";
import { dueTrials,trialReview,recordVerdict,verdict } from "./trial-review";
import { learningReview, trialInput, createTrial } from "./learning-review";
import { backlog } from "./backlog";
import { isRealDay, reportBody, reportSections } from "@lifeos/shared";
import { actionSteps, actionOrigin, findAction, markAction, reportActions } from "./action-origin";
import { timeline } from "./timeline";
import { ConflictException, BadRequestException, Body, Controller, Get, Param, ParseIntPipe, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";
import { MonitorsService } from "../monitors/monitors.service";

const WEEK_RE = /^\d{4}-W\d{2}$/;

const patterns = {
  weekly: WEEK_RE,
  monthly: /^\d{4}-(0[1-9]|1[012])$/,
  quarterly: /^\d{4}-Q[1-4]$/,
  yearly: /^\d{4}$/,
};
type Kind = keyof typeof patterns;
const Period = z.object({
  sections: z.array(z.enum(reportSections)).max(reportSections.length).optional(),
  expectedUpdatedAt: z.string().datetime().nullable().optional(),
  periodKey: z.string().min(4).max(8),
  kind: z.enum(["weekly", "monthly", "quarterly", "yearly"]),
});
const ActionDto = Period.extend({
  nextYearAction:z.boolean().optional(),
  title: z.string().trim().min(1).max(200),
  decision: z.string().trim().min(1).max(1900),
  projectId: z.number().int().positive().optional(),
  dueDay: z.string().refine(isRealDay, "日期无效").optional(),
});
const ReflectionDto = Period.extend({
  content: z.string().trim().min(1).max(20000),
});

/** 本地时区当天的 YYYY-MM-DD */
function localDay(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function localMonth(d: Date = new Date()): string {
  return localDay(d).slice(0, 7);
}

/** ISO 周键："2026-W48" */
function weekKeyOf(day: string): string {
  const d = new Date(`${day}T00:00:00`);
  const target = new Date(d.valueOf());
  const dayNr = (d.getDay() + 6) % 7;
  target.setDate(target.getDate() - dayNr + 3); // 周四决定所属周
  const firstThursday = new Date(target.getFullYear(), 0, 4);
  const diff = target.valueOf() - firstThursday.valueOf();
  const week = 1 + Math.round(diff / (7 * 86400_000));
  return `${target.getFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** 当前周期内的 [startDay, endDay]（闭区间，字符串字典序比较） */
function periodBounds(kind: Kind, periodKey: string): [string, string] {
  if (kind === "yearly") return [periodKey + "-01-01", periodKey + "-12-31"];
  if (kind === "quarterly") {
    const year = Number(periodKey.slice(0, 4)),
      end = Number(periodKey.slice(-1)) * 3;
    return [localDay(new Date(year, end - 3, 1)), localDay(new Date(year, end, 0))];
  }
  if (kind === "monthly") {
    const [y, m] = periodKey.split("-").map(Number) as [number, number];
    const end = new Date(y, m, 0);
    return [`${periodKey}-01`, localDay(end)];
  }
  // weekly：周键 "2026-W48" → 该周周一
  const [yStr, wStr] = periodKey.split("-W");
  const jan4 = new Date(`${yStr}-01-04T00:00:00`);
  const monday = new Date(jan4);
  monday.setDate(jan4.getDate() - ((jan4.getDay() + 6) % 7) + (Number(wStr) - 1) * 7);
  const endD = new Date(monday);
  endD.setDate(monday.getDate() + 6);
  return [localDay(monday), localDay(endD)];
}

@Controller("reports")
export class ReportsController {
  constructor(
    private readonly db: PrismaService,
    private readonly monitors: MonitorsService,
  ) {}

  /**
   * 周期复盘聚合（调研报告 §6.2-4）：
   * 任务完成/逾期、习惯打卡率、收支摘要、笔记积累、监控买入信号 —— 一次请求带齐，人的判断单独存 Reflection。
   */
  @Get("annual-areas")
  annualAreaReview(@Query("year") year:string){
    if(typeof year!=="string"||!patterns.yearly.test(year)||Number(year)<1000||Number(year)>9998)
      throw new BadRequestException("请选择有效年份");
    return this.db.$transaction(tx=>annualAreas(tx,year));
  }

  @Get("annual-decisions")
  decisionHistory(@Query("year") year:string){
    if(typeof year!=="string"||!patterns.yearly.test(year)||Number(year)<1000||Number(year)>9998)
      throw new BadRequestException("请选择有效年份");
    return this.db.$transaction(tx=>annualDecisions(tx,year));
  }

  @Post("annual-export")
  annualExport(@Body(new ZodPipe(z.object({
    year: z.string().regex(/^\d{4}$/).refine(year => Number(year) >= 1000 && Number(year) <= 9998),
    ids: z.array(z.number().int().positive()).max(30),
    bodies: z.boolean(),
    reflection: z.boolean(),
  }))) input: {year:string;ids:number[];bodies:boolean;reflection:boolean}) {
    return this.db.$transaction(async tx => {
      const ids = new Set(input.ids);
      const entries = ids.size ? (await annualDecisions(tx,input.year)).filter(row => ids.has(row.id)) : [];
      if (entries.length !== ids.size) throw new ConflictException("部分记录已不可用，请重新选择");
      const notes = input.bodies && ids.size ? await tx.note.findMany({
        where:{id:{in:[...ids]}},select:{id:true,body:true}
      }) : [];
      const bodies = new Map(notes.map(note => [note.id,note.body]));
      const reflection = input.reflection ? await tx.reflection.findUnique({
        where:{periodKey_kind:{periodKey:input.year,kind:"yearly"}},select:{content:true}
      }) : null;
      if (input.reflection && !reflection) throw new ConflictException("请先保存年度复盘");
      return {entries:entries.map(row => ({...row,body:bodies.get(row.id)})),reflection:reflection?.content ?? null};
    });
  }

  @Post("quarter-review")
  saveQuarterReview(@Body(new ZodPipe(reflectionInput)) input:z.infer<typeof reflectionInput>){
    const [start,end]=periodBounds("quarterly",input.period);
    return this.db.$transaction(tx=>reflectQuarter(tx,input,new Date(start+"T00:00:00"),new Date(end+"T23:59:59.999")));
  }

  @Get("date-changes")
  weeklyDateChanges(@Query("period") period:string) {
    if(typeof period!=="string"||!WEEK_RE.test(period))throw new BadRequestException("请选择有效的周次");
    const [start,end]=periodBounds("weekly",period);
    if(weekKeyOf(start)!==period)throw new BadRequestException("周次不存在");
    return this.db.$transaction(tx=>dateReview(tx,start,end));
  }

  @Get("trials")
  weeklyTrials(@Query("period") period:string) {
    if(typeof period!=="string"||!WEEK_RE.test(period))throw new BadRequestException("请选择有效的周次");
    const [start,end]=periodBounds("weekly",period);
    if(weekKeyOf(start)!==period)throw new BadRequestException("周次不存在");
    return this.db.$transaction(tx=>dueTrials(tx,start,end));
  }

  @Get("trials/:id")
  trialComparison(@Param("id",ParseIntPipe) id:number){
    return this.db.$transaction(tx=>trialReview(tx,id));
  }

  @Post("trials/:id")
  trialVerdict(@Param("id",ParseIntPipe) id:number,@Body(new ZodPipe(verdict)) input:z.infer<typeof verdict>){
    return this.db.$transaction(tx=>recordVerdict(tx,id,input));
  }

  @Post("learning/trial")
  startTrial(@Body(new ZodPipe(trialInput)) input:z.infer<typeof trialInput>){
    const today=localDay();
    const [start]=periodBounds("weekly",input.period);
    return this.db.$transaction(tx=>createTrial(tx,input,new Date(start+"T00:00:00"),today,weekKeyOf(today)));
  }

  @Get("learning")
  weeklyLearning(@Query("period") period:string) {
    if (typeof period!=="string" || !WEEK_RE.test(period)) throw new BadRequestException("请选择有效的周次");
    const [start]=periodBounds("weekly",period);
    if (weekKeyOf(start)!==period) throw new BadRequestException("周次不存在");
    return this.db.$transaction(tx=>learningReview(tx,new Date(start+"T00:00:00")));
  }

  @Get()
  async report(
    @Query("kind") kind?: string,
    @Query("period") period?: string,
    @Query("reflectionOnly") reflectionOnly?: string,
  ) {
    const k: Kind = kind === "monthly" || kind === "quarterly" || kind === "yearly" ? kind : "weekly";
    const refDay = localDay();
    const currentPeriod = {
      weekly: weekKeyOf(refDay),
      monthly: localMonth(),
      quarterly: refDay.slice(0, 4) + "-Q" + Math.ceil(Number(refDay.slice(5, 7)) / 3),
      yearly: refDay.slice(0, 4),
    }[k];
    const periodKey = period && patterns[k].test(period) ? period : currentPeriod;
    if (reflectionOnly === "1") {
      const reflection = await this.db.reflection.findUnique({
        where: { periodKey_kind: { periodKey, kind: k } },
      });
      return { periodKey, kind: k, reflection: reflection ?? null };
    }

    const [startDay, endDay] = periodBounds(k, periodKey);
    const startDt = new Date(`${startDay}T00:00:00`);
    const endDt = new Date(`${endDay}T23:59:59.999`);

    const [tasksDone, tasksCreated, tasksOverdue, habits, entries, notesCount, monitors, healthLogs] =
      await Promise.all([
        this.db.task.count({ where: { doneAt: { gte: startDt, lte: endDt } } }),
        this.db.task.count({ where: { createdAt: { gte: startDt, lte: endDt } } }),
        backlog(this.db, startDt, endDt, endDay, refDay),
        this.db.habit.findMany({
          where: { OR: [
            { archived: false, createdAt: { lte: endDt } },
            { checks: { some: { day: { gte: startDay, lte: endDay } } } },
          ] },
          select: {
            name: true, emoji: true, archived: true,
            _count: { select: { checks: { where: { day: { gte: startDay, lte: endDay } } } } },
          },
        }),
        this.db.ledgerEntry.findMany({ where: { spentOn: { gte: startDay, lte: endDay } } }),
        this.db.note.count({ where: { reportKey: null, createdAt: { gte: startDt, lte: endDt } } }),
        this.db.monitorItem.findMany({ where: { status: "active" } }),
        this.db.healthLog.findMany({ orderBy: { day: "asc" }, where: { day: { gte: startDay, lte: endDay } } }),
      ]);

    const habitsRows = habits.map((h) => ({
      name: h.name,
      emoji: h.emoji,
      archived: h.archived,
      weekCount: h._count.checks,
    }));
    const habitChecks = habitsRows.reduce((s, h) => s + h.weekCount, 0);

    const incomeCents = entries.filter((e) => e.kind === "income").reduce((s, e) => s + e.cents, 0);
    const expenseCents = entries.filter((e) => e.kind === "expense").reduce((s, e) => s + e.cents, 0);

    // 健康聚合：只统计有记录的字段
    const weights = healthLogs.map((h) => h.weightGrams).filter((g): g is number => g != null);
    const sleeps = healthLogs.map((h) => h.sleepMinutes).filter((m): m is number => m != null);
    const exercises = healthLogs.map((h) => h.exerciseMinutes).filter((m): m is number => m != null);
    const health = {
      loggedDays: healthLogs.length,
      exerciseMinutes: exercises.reduce((s, m) => s + m, 0),
      exerciseDays: exercises.filter((m) => m > 0).length,
      avgSleepMinutes: sleeps.length ? Math.round(sleeps.reduce((s, m) => s + m, 0) / sleeps.length) : null,
      weightStartKg: weights.length ? Math.round(weights[0]! / 10) / 100 : null,
      weightEndKg: weights.length ? Math.round(weights[weights.length - 1]! / 10) / 100 : null,
    };

    const buyAlerts = [];
    for (const m of monitors) {
      const advice = await this.monitors.assessItem(m);
      if (advice.signal !== "buy") continue;
      const values = await this.monitors.valuesAsc(m.id);
      buyAlerts.push({
        id: m.id,
        name: m.name,
        emoji: m.emoji,
        value: values[values.length - 1] ?? null,
        targetValue: m.targetValue,
        unit: m.unit,
        reason: advice.reason,
      });
    }

    const reflection = await this.db.reflection.findUnique({
      where: { periodKey_kind: { periodKey, kind: k } },
    });

    const actions = await actionSteps(this.db, periodKey);
    const activity = await timeline(this.db, startDt, endDt, k==="quarterly");
    return {
      activity: {
        ...activity,
        events: activity.events.map((e) => ({ ...e, at: localDay(e.at) + "T" + e.at.toTimeString().slice(0, 8) })),
      },
      actions,
      currentPeriod,
      periodKey,
      kind: k,
      bounds: { start: startDay, end: endDay },
      tasks: { done: tasksDone, created: tasksCreated, overdue: tasksOverdue.closing, backlog: tasksOverdue },
      habits: { checkCount: habitChecks, items: habitsRows },
      ledger: {
        incomeYuan: incomeCents / 100,
        expenseYuan: expenseCents / 100,
        balanceYuan: (incomeCents - expenseCents) / 100,
      },
      notes: { created: notesCount },
      health,
      monitors: { buyAlerts },
      reflection: reflection ?? null,
    };
  }

  @Post("action")
  action(@Body(new ZodPipe(ActionDto)) dto: z.infer<typeof ActionDto>) {
    if (!patterns[dto.kind].test(dto.periodKey)) throw new BadRequestException("周期与报告类型不匹配");
    const origin = actionOrigin(dto.periodKey);
    const notes = origin + "\n" + dto.decision;
    return this.db.$transaction(async tx => {
      const existing = await findAction(tx, dto.periodKey, dto.decision);
      if(!existing&&dto.nextYearAction){
        if(dto.kind!=="yearly"||!dto.dueDay||dto.dueDay<localDay()||dto.dueDay.slice(0,4)!==String(Number(dto.periodKey)+1))
          throw new BadRequestException("请选择复盘次年且不早于今天的日期");
        if(dto.projectId&&!await tx.project.findFirst({where:{id:dto.projectId,status:{in:["active","idea"]}}}))
          throw new ConflictException("项目状态已变化，请重新选择");
      }
      if(!existing && !dto.nextYearAction && dto.projectId && !await tx.project.findUnique({where:{id:dto.projectId}}))
        throw new ConflictException("项目已移除，请重新选择");
      const task = existing ?? await tx.task.create({
        data:{title:dto.title,notes,projectId:dto.projectId,dueDay:dto.dueDay},select:{id:true}
      });
      await markAction(tx, task.id, dto.periodKey, dto.decision);
      const note = await tx.note.findUnique({where:{reportKey:dto.kind+"/"+dto.periodKey},select:{id:true}});
      if(note){
        const link={sourceType:"note",sourceId:note.id,targetType:"task",targetId:task.id,relation:"related"};
        if(!await tx.entityLink.findFirst({where:link}))await tx.entityLink.create({data:link});
      }
      return {id:task.id,created:!existing};
    });
  }

  /** 保存人的复盘判断（一个周期一篇，可覆盖更新） */
  @Post("reflection")
  async saveReflection(@Body(new ZodPipe(ReflectionDto)) dto: z.infer<typeof ReflectionDto>) {
    return this.archive(dto, dto.content);
  }

  @Post("archive")
  archiveStats(@Body(new ZodPipe(Period)) dto: z.infer<typeof Period>) {
    return this.archive(dto);
  }

  private async archive({ kind, periodKey, expectedUpdatedAt, sections }: z.infer<typeof Period>, draft?: string) {
    if (!patterns[kind].test(periodKey)) throw new BadRequestException("周期与报告类型不匹配");
    const report = await this.report(kind, periodKey);
    if (!("tasks" in report) || !report.tasks) throw new Error("无法获取统计");
    const content = draft ?? report.reflection?.content;
    const label = { weekly: "周报", monthly: "月报", quarterly: "季报", yearly: "年报" }[kind];
    const reportKey = kind + "/" + periodKey;
    const body = reportBody(report, content, sections);
    return this.db.$transaction(async (tx) => {
      const current = await tx.reflection.findUnique({ where: { periodKey_kind: { periodKey, kind } } });
      const version = current?.updatedAt.toISOString() ?? null;
      if (
        version !==
          (expectedUpdatedAt === undefined
            ? (report.reflection?.updatedAt.toISOString() ?? null)
            : expectedUpdatedAt) ||
        (!draft && version !== (report.reflection?.updatedAt.toISOString() ?? null))
      )
        throw new ConflictException("复盘已在其他窗口修改，请保留草稿并核对最新版本");
      if (draft)
        await tx.reflection.upsert({
          where: { periodKey_kind: { periodKey, kind } },
          create: { kind, periodKey, content: draft },
          update: { content: draft },
        });
      const note = await tx.note.upsert({
        where: { reportKey },
        create: {
          title: periodKey + " · " + label,
          tags: "个人成长," + label,
          inbox: false,
          reportKey,
          body,
        },
        update: { body },
      });
      const actions = await reportActions(tx, periodKey);
      if(actions.length){
        const ref={sourceType:"note",sourceId:note.id,targetType:"task",relation:"related"};
        const linked=new Set((await tx.entityLink.findMany({where:ref})).map(l=>l.targetId));
        const missing=actions.filter(t=>!linked.has(t.id)).map(t=>({...ref,targetId:t.id}));
        if(missing.length)await tx.entityLink.createMany({data:missing});
      }
      return { ok: true, periodKey, kind, noteId: note.id };
    });
  }

  /** 可选：列出有复盘记录的周期 */
  @Get("reflections")
  list() {
    return this.db.reflection.findMany({ orderBy: { periodKey: "desc" }, take: 52 });
  }
}

import { Body, Controller, Get, Injectable, Logger, Post } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";

/** 备份文件里 data 字段的完整表清单（新增表必须同步这里，否则会漏备份） */
const TABLES = [
  "readingPlans",
  "readingArticles",
  "readingHighlights",
  "readingWords",
  "tasks",
  "taskRecurrences",
  "calendarEvents",
  "habits",
  "habitChecks",
  "ledgerEntries",
  "diaryEntries",
  "goals",
  "goalProgress",
  "notes",
  "entityLinks",
  "projects",
  "milestones",
  "renewals",
  "leads",
  "monitorItems",
  "monitorSamples",
  "reflections",
  "healthLogs",
  "healthSources",
  "contacts",
  "contactInteractions",
] as const;

const RestoreDto = z.object({
  mode: z.enum(["replace", "merge"]).default("merge"),
  data: z.object({
    readingPlans: z.array(z.record(z.unknown())).default([]),
    readingArticles: z.array(z.record(z.unknown())).default([]),
    readingHighlights: z.array(z.record(z.unknown())).default([]),
    readingWords: z.array(z.record(z.unknown())).default([]),
    tasks: z.array(z.record(z.unknown())).default([]),
    taskRecurrences: z.array(z.record(z.unknown())).default([]),
    calendarEvents: z.array(z.record(z.unknown())).default([]),
    habits: z.array(z.record(z.unknown())).default([]),
    habitChecks: z.array(z.record(z.unknown())).default([]),
    ledgerEntries: z.array(z.record(z.unknown())).default([]),
    diaryEntries: z.array(z.record(z.unknown())).default([]),
    goals: z.array(z.record(z.unknown())).default([]),
    goalProgress: z.array(z.record(z.unknown())).default([]),
    notes: z.array(z.record(z.unknown())).default([]),
    entityLinks: z.array(z.record(z.unknown())).default([]),
    projects: z.array(z.record(z.unknown())).default([]),
    milestones: z.array(z.record(z.unknown())).default([]), // v3 起新增；旧备份文件没有这一项
    renewals: z.array(z.record(z.unknown())).default([]),
    leads: z.array(z.record(z.unknown())).default([]),
    monitorItems: z.array(z.record(z.unknown())).default([]),
    monitorSamples: z.array(z.record(z.unknown())).default([]),
    reflections: z.array(z.record(z.unknown())).default([]),
    healthLogs: z.array(z.record(z.unknown())).default([]),
    healthSources: z.array(z.record(z.unknown())).default([]),
    contacts: z.array(z.record(z.unknown())).default([]),
    contactInteractions: z.array(z.record(z.unknown())).default([]),
  }),
});

const SettingDto = z.object({
  dir: z.string().trim().max(500).nullish(),
  enabled: z.boolean().optional(),
  keepCount: z.number().int().min(1).max(365).optional(),
});

/** 定时自动备份：每 30 分钟看一眼，当天只跑一次 */
const TICK_MS = 30 * 60 * 1000;

/**
 * 恢复任务时的入库顺序：子任务的 parentId 是外键，父任务必须先入库。
 * 按依赖关系重排（父在子前）；父任务不在本批数据里的（合并恢复时库里已有）原样处理。
 */
function tasksParentsFirst(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  const byId = new Map<unknown, Record<string, unknown>>();
  for (const r of rows) if (r.id !== undefined && r.id !== null) byId.set(r.id, r);
  const out: Record<string, unknown>[] = [];
  const placed = new Set<unknown>();
  const visiting = new Set<unknown>();
  const visit = (r: Record<string, unknown>) => {
    const id = r.id;
    if (placed.has(id) || visiting.has(id)) return;
    visiting.add(id);
    const parent = byId.get(r.parentId as unknown);
    if (parent) visit(parent);
    visiting.delete(id);
    placed.add(id);
    out.push(r);
  };
  for (const r of rows) visit(r);
  return out;
}

@Injectable()
export class BackupService {
  private readonly logger = new Logger(BackupService.name);
  private running = false;

  constructor(private readonly db: PrismaService) {}

  /** 全量导出：单 JSON，含全部业务表。字段名与 Prisma 一致，可直接回灌。 */
  async exportAll() {
    const data = {
      readingPlans: await this.db.readingPlan.findMany(),
      readingArticles: await this.db.readingArticle.findMany(),
      readingHighlights: await this.db.readingHighlight.findMany(),
      readingWords: await this.db.readingWord.findMany(),
      tasks: await this.db.task.findMany(),
      taskRecurrences: await this.db.taskRecurrence.findMany(),
      calendarEvents: await this.db.calendarEvent.findMany(),
      habits: await this.db.habit.findMany(),
      habitChecks: await this.db.habitCheck.findMany(),
      ledgerEntries: await this.db.ledgerEntry.findMany(),
      diaryEntries: await this.db.diaryEntry.findMany(),
      goals: await this.db.goal.findMany(),
      goalProgress: await this.db.goalProgress.findMany(),
      notes: await this.db.note.findMany(),
      entityLinks: await this.db.entityLink.findMany(),
      projects: await this.db.project.findMany(),
      milestones: await this.db.milestone.findMany(),
      renewals: await this.db.renewal.findMany(),
      leads: await this.db.lead.findMany(),
      monitorItems: await this.db.monitorItem.findMany(),
      monitorSamples: await this.db.monitorSample.findMany(),
      reflections: await this.db.reflection.findMany(),
      healthLogs: await this.db.healthLog.findMany(),
      healthSources: await this.db.healthSource.findMany(),
      contacts: await this.db.contact.findMany(),
      contactInteractions: await this.db.contactInteraction.findMany(),
    };
    return {
      schemaVersion: 5,
      exportedAt: new Date().toISOString(),
      app: "LifeOS",
      tables: TABLES,
      data,
    };
  }

  /** 设置单行（没有则建默认行） */
  async setting() {
    const current = await this.db.backupSetting.findFirst();
    if (current) return current;
    return this.db.backupSetting.create({ data: {} });
  }

  async updateSetting(dto: z.infer<typeof SettingDto>) {
    const current = await this.setting();
    return this.db.backupSetting.update({ where: { id: current.id }, data: dto });
  }

  /** 写一份备份到磁盘，并按 keepCount 清理旧文件 */
  async writeToDisk(dir: string, keepCount: number) {
    const payload = await this.exportAll();
    await fs.mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const filePath = path.join(dir, `lifeos-backup-${stamp}.json`);
    await fs.writeFile(filePath, JSON.stringify(payload, null, 2), "utf8");

    const files = (await fs.readdir(dir))
      .filter((f) => /^lifeos-backup-.*\.json$/.test(f))
      .sort()
      .reverse();
    for (const old of files.slice(keepCount)) {
      await fs.unlink(path.join(dir, old)).catch(() => undefined);
    }

    const setting = await this.setting();
    await this.db.backupSetting.update({
      where: { id: setting.id },
      data: { lastRunAt: new Date(), lastError: null, lastFilePath: filePath },
    });
    return { filePath, kept: Math.min(files.length, keepCount) };
  }

  /** 当天是否还没自动备份过 */
  async dueToday(): Promise<boolean> {
    const s = await this.setting();
    if (!s.enabled || !s.dir) return false;
    if (!s.lastRunAt) return true;
    return s.lastRunAt.toISOString().slice(0, 10) !== new Date().toISOString().slice(0, 10);
  }

  /** 执行一次自动备份；失败原因落到 lastError */
  async runAuto(): Promise<void> {
    const s = await this.setting();
    if (!s.dir) return;
    try {
      const { filePath } = await this.writeToDisk(s.dir, s.keepCount);
      this.logger.log(`auto backup written: ${filePath}`);
    } catch (e) {
      const message = e instanceof Error ? e.message : "备份失败";
      await this.db.backupSetting
        .update({ where: { id: s.id }, data: { lastError: message.slice(0, 300) } })
        .catch(() => undefined);
      this.logger.warn(`auto backup failed: ${message}`);
    }
  }

  /** 每 30 分钟巡检；当天只跑一次 */
  @Interval(TICK_MS)
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      if (!(await this.dueToday())) return;
      await this.runAuto();
    } finally {
      this.running = false;
    }
  }
}

@Controller("backup")
export class BackupController {
  constructor(
    private readonly db: PrismaService,
    private readonly service: BackupService,
  ) {}

  /** 全量导出（前端直接下载） */
  @Get("export")
  export() {
    return this.service.exportAll();
  }

  /** 备份设置（单行） */
  @Get("setting")
  setting() {
    return this.service.setting();
  }

  @Post("setting")
  updateSetting(@Body(new ZodPipe(SettingDto)) dto: z.infer<typeof SettingDto>) {
    return this.service.updateSetting(dto);
  }

  /** 立即备份到设置里的目录 */
  @Post("run")
  async run() {
    const s = await this.service.setting();
    if (!s.dir) return { ok: false, error: "还没有配置备份目录" };
    try {
      const res = await this.service.writeToDisk(s.dir, s.keepCount);
      return { ok: true, ...res };
    } catch (e) {
      const message = e instanceof Error ? e.message : "备份失败";
      await this.db.backupSetting
        .update({ where: { id: s.id }, data: { lastError: message.slice(0, 300) } })
        .catch(() => undefined);
      return { ok: false, error: message };
    }
  }

  /** 恢复：replace 清空后按导出结构写入；merge 跳过与现有 id 冲突的行。 */
  @Post("restore")
  async restore(@Body(new ZodPipe(RestoreDto)) body: z.infer<typeof RestoreDto>) {
    const { mode, data } = body;
    let inserted = 0;

    // 各表里指向其它表的外键。恢复时逐个核对，指向"本批数据和现有库里都没有"的记录就置空
    type RefModel = { findUnique(args: { where: { id: number }; select: { id: true } }): Promise<{ id: number } | null> };
    const ref: Record<string, RefModel> = {
      projectId: this.db.project,
      milestoneId: this.db.milestone,
      parentId: this.db.task,
      habitId: this.db.habit,
      contactId: this.db.contact,
      itemId: this.db.monitorItem,
    };
    /**
     * 引用完整性：只备份了一部分数据、或备份之后上级 / 项目已被删除时，行里的外键可能悬空。
     * 把悬空引用置空后照常恢复这条记录，而不是让整次恢复被外键约束打断。
     */
    const dropDangling = async (row: Record<string, unknown>, fields: string[]): Promise<Record<string, unknown>> => {
      let out = row;
      for (const f of fields) {
        const id = row[f];
        const model = ref[f];
        if (id == null || !model) continue;
        if (await model.findUnique({ where: { id: id as number }, select: { id: true } })) continue;
        if (out === row) out = { ...row };
        out[f] = null;
      }
      return out;
    };

    if (mode === "replace") {
      // 外键顺序：先删带关联的
      await this.db.$transaction([
        this.db.readingHighlight.deleteMany(),
        this.db.readingArticle.deleteMany(),
        this.db.readingWord.deleteMany(),
        this.db.readingPlan.deleteMany(),
        this.db.calendarEvent.deleteMany(),
        this.db.taskRecurrence.deleteMany(),
        this.db.monitorSample.deleteMany(),
        this.db.monitorItem.deleteMany(),
        this.db.habitCheck.deleteMany(),
        this.db.habit.deleteMany(),
        this.db.ledgerEntry.deleteMany(),
        this.db.task.deleteMany(),
        this.db.milestone.deleteMany(),
        this.db.project.deleteMany(),
        this.db.diaryEntry.deleteMany(),
        this.db.goalProgress.deleteMany(),
        this.db.goal.deleteMany(),
        this.db.entityLink.deleteMany(),
        this.db.note.deleteMany(),
        this.db.renewal.deleteMany(),
        this.db.lead.deleteMany(),
        this.db.reflection.deleteMany(),
        this.db.healthLog.deleteMany(),
        this.db.healthSource.deleteMany(),
        this.db.contactInteraction.deleteMany(),
        this.db.contact.deleteMany(),
      ]);
    }

    for (const row of data.readingPlans) {
      if (mode === "merge" && await this.db.readingPlan.findUnique({ where: { id: 1 } })) continue;
      await this.db.readingPlan.create({ data: row as never });
      inserted++;
    }
    // 合并时按文章来源匹配，不能把另一份备份的同号批注挂到不同文章上。
    const articles = new Map<number, number>();
    for (const row of data.readingArticles) {
      const { id, ...fields } = row;
      const found = await this.db.readingArticle.findUnique({ where: { sourceKey: row.sourceKey as string } });
      if (found) { articles.set(id as number, found.id); continue; }
      if (mode === "merge" && row.day && await this.db.readingArticle.findUnique({ where: { day: row.day as string } })) continue;
      const article = await this.db.readingArticle.create({ data: (mode === "merge" ? fields : row) as never });
      articles.set(id as number, article.id);
      inserted++;
    }
    for (const row of data.readingHighlights) {
      const articleId = articles.get(row.articleId as number);
      if (!articleId) continue;
      const paragraph = row.paragraph as number;
      if (mode === "merge" && await this.db.readingHighlight.findUnique({ where: { articleId_paragraph: { articleId, paragraph } } })) continue;
      await this.db.readingHighlight.create({ data: { id: mode === "merge" ? undefined : row.id as number, paragraph, articleId, note: row.note as string } });
      inserted++;
    }
    for (const row of data.readingWords) {
      if (mode === "merge" && await this.db.readingWord.findUnique({ where: { word: row.word as string } })) continue;
      const { id, ...fields } = row;
      await this.db.readingWord.create({ data: (mode === "merge" ? fields : row) as never });
      inserted++;
    }

    // 顺序：projects / milestones / habits 先于依赖它们的 task、ledger、lead
    for (const row of data.projects) {
      if (mode === "merge" && (await this.db.project.findUnique({ where: { id: row.id as number } }))) continue;
      await this.db.project.create({ data: row as never });
      inserted++;
    }
    for (const row of data.milestones) {
      if (mode === "merge" && (await this.db.milestone.findUnique({ where: { id: row.id as number } }))) continue;
      await this.db.milestone.create({ data: (await dropDangling(row, ["projectId"])) as never });
      inserted++;
    }
    for (const row of data.taskRecurrences) {
      if (mode === "merge" && (await this.db.taskRecurrence.findUnique({ where: { id: row.id as number } }))) continue;
      await this.db.taskRecurrence.create({ data: (await dropDangling(row, ["projectId", "milestoneId"])) as never });
      inserted++;
    }
    for (const row of data.calendarEvents) {
      if (mode === "merge" && (await this.db.calendarEvent.findUnique({ where: { id: row.id as number } }))) continue;
      await this.db.calendarEvent.create({ data: (await dropDangling(row, ["projectId"])) as never });
      inserted++;
    }
    // 习惯先于打卡记录（打卡记录带 habitId 外键）
    for (const row of data.habits) {
      if (mode === "merge" && (await this.db.habit.findUnique({ where: { id: row.id as number } }))) continue;
      await this.db.habit.create({ data: row as never });
      inserted++;
    }
    // 任务先重排成"父在子前"，子任务的 parentId 外键才不会落空
    for (const row of tasksParentsFirst(data.tasks)) {
      if (mode === "merge" && (await this.db.task.findUnique({ where: { id: row.id as number } }))) continue;
      await this.db.task.create({ data: (await dropDangling(row, ["parentId", "projectId", "milestoneId"])) as never });
      inserted++;
    }
    for (const row of data.habitChecks) {
      if (mode === "merge" && (await this.db.habitCheck.findFirst({ where: { habitId: row.habitId as number, day: row.day as string } }))) continue;
      await this.db.habitCheck.create({ data: (await dropDangling(row, ["habitId"])) as never });
      inserted++;
    }
    for (const row of data.ledgerEntries) {
      if (mode === "merge" && (await this.db.ledgerEntry.findUnique({ where: { id: row.id as number } }))) continue;
      await this.db.ledgerEntry.create({ data: (await dropDangling(row, ["projectId"])) as never });
      inserted++;
    }
    for (const row of data.diaryEntries) {
      if (mode === "merge" && (await this.db.diaryEntry.findUnique({ where: { id: row.id as number } }))) continue;
      await this.db.diaryEntry.create({ data: row as never });
      inserted++;
    }
    for (const row of data.goals) {
      if (mode === "merge" && (await this.db.goal.findUnique({ where: { id: row.id as number } }))) continue;
      await this.db.goal.create({ data: row as never });
      inserted++;
    }
    for (const row of data.goalProgress) {
      if (mode === "merge" && (await this.db.goalProgress.findUnique({ where: { id: row.id as number } }))) continue;
      if (!(await this.db.goal.findUnique({ where: { id: row.goalId as number } }))) continue;
      await this.db.goalProgress.create({ data: row as never });
      inserted++;
    }
    for (const row of data.notes) {
      if (mode === "merge" && (await this.db.note.findUnique({ where: { id: row.id as number } }))) continue;
      await this.db.note.create({ data: row as never });
      inserted++;
    }
    for (const row of data.renewals) {
      if (mode === "merge" && (await this.db.renewal.findUnique({ where: { id: row.id as number } }))) continue;
      await this.db.renewal.create({ data: row as never });
      inserted++;
    }
    for (const row of data.leads) {
      if (mode === "merge" && (await this.db.lead.findUnique({ where: { id: row.id as number } }))) continue;
      await this.db.lead.create({ data: (await dropDangling(row, ["projectId"])) as never });
      inserted++;
    }
    for (const row of data.monitorItems) {
      if (mode === "merge" && (await this.db.monitorItem.findUnique({ where: { id: row.id as number } }))) continue;
      await this.db.monitorItem.create({ data: row as never });
      inserted++;
    }
    for (const row of data.monitorSamples) {
      if (mode === "merge" && (await this.db.monitorSample.findUnique({ where: { id: row.id as number } }))) continue;
      await this.db.monitorSample.create({ data: (await dropDangling(row, ["itemId"])) as never });
      inserted++;
    }
    for (const row of data.reflections) {
      if (mode === "merge" && (await this.db.reflection.findFirst({ where: { periodKey: row.periodKey as string, kind: row.kind as string } }))) continue;
      await this.db.reflection.create({ data: row as never });
      inserted++;
    }
    for (const row of data.healthLogs) {
      if (mode === "merge" && (await this.db.healthLog.findUnique({ where: { day: row.day as string } }))) continue;
      await this.db.healthLog.create({ data: row as never });
      inserted++;
    }
    for (const row of data.healthSources) {
      if (mode === "merge" && (await this.db.healthSource.findUnique({ where: { id: row.id as number } }))) continue;
      await this.db.healthSource.create({ data: row as never });
      inserted++;
    }
    // 联系人先于互动记录（互动记录带 contactId 外键）
    for (const row of data.contacts) {
      if (mode === "merge" && (await this.db.contact.findUnique({ where: { id: row.id as number } }))) continue;
      await this.db.contact.create({ data: row as never });
      inserted++;
    }
    for (const row of data.contactInteractions) {
      if (mode === "merge" && (await this.db.contactInteraction.findUnique({ where: { id: row.id as number } }))) continue;
      await this.db.contactInteraction.create({ data: (await dropDangling(row, ["contactId"])) as never });
      inserted++;
    }
    const entityExists = async (type: unknown, id: unknown) => {
      if (typeof id !== "number" || !Number.isInteger(id)) return false;
      switch (type) {
        case "project": return Boolean(await this.db.project.findUnique({ where: { id }, select: { id: true } }));
        case "task": return Boolean(await this.db.task.findUnique({ where: { id }, select: { id: true } }));
        case "goal": return Boolean(await this.db.goal.findUnique({ where: { id }, select: { id: true } }));
        case "note": return Boolean(await this.db.note.findUnique({ where: { id }, select: { id: true } }));
        case "contact": return Boolean(await this.db.contact.findUnique({ where: { id }, select: { id: true } }));
        default: return false;
      }
    };
    for (const row of data.entityLinks) {
      if (mode === "merge" && (await this.db.entityLink.findUnique({ where: { id: row.id as number } }))) continue;
      if (!(await entityExists(row.sourceType, row.sourceId)) || !(await entityExists(row.targetType, row.targetId))) continue;
      await this.db.entityLink.create({ data: row as never });
      inserted++;
    }

    return { ok: true, mode, inserted };
  }
}

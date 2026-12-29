import { clearRecycle } from "./recycle";
import { randomUUID } from "node:crypto";
import { applyPlan, checksum, legacyReadingChecksum, planRestore, snapshot, tables as TABLES, type Dump } from "./restore-plan";
import {
  BadRequestException,
  ConflictException,
  Body,
  Controller,
  Get,
  Injectable,
  Logger,
  Post,
} from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";

const RestoreDto = z.preprocess(
  (raw) => {
    // 旧版备份允许缺少新增表，局部数据只能走合并。
    const input = raw as { mode?: string; checksum?: string; data?: Partial<Dump> } | null;
    const verifiedLegacy=!!input?.checksum&&!!input.data&&input.checksum===legacyReadingChecksum(input.data);
    if(verifiedLegacy)return {...input,checksum:checksum({...input.data,readingReceipts:[],readingWordContexts:[]} as Dump)};
    if (input?.mode === "replace" && !TABLES.every((k) => Array.isArray(input.data?.[k]))) {
      throw new BadRequestException("备份缺少数据表，不能完整替换，请改用合并");
    }
    return raw;
  },
  z.object({
    token: z.string().optional(),
    checksum: z.string().optional(),
    mode: z.enum(["replace", "merge"]).default("merge"),
    data: z
      .object({
        readingPlans: z.array(z.record(z.unknown())).default([]),
        readingArticles: z.array(z.record(z.unknown())).default([]),
        readingHighlights: z.array(z.record(z.unknown())).default([]),
        readingWords: z.array(z.record(z.unknown())).default([]),
        readingReceipts: z.array(z.record(z.unknown())).default([]),
        readingWordContexts: z.array(z.record(z.unknown())).default([]),
        cycles: z.array(z.record(z.unknown())).default([]),
        taskDependencies: z.array(z.record(z.unknown())).default([]),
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
      })
      .strict(),
  }),
);

const SettingDto = z.object({
  dir: z.string().trim().max(500).nullish(),
  enabled: z.boolean().optional(),
  keepCount: z.number().int().min(1).max(365).optional(),
});

/** 定时自动备份：每 30 分钟看一眼，当天只跑一次 */
const TICK_MS = 30 * 60 * 1000;

// Keep incomplete files out of the rotation set, including when a write fails.
async function publish(dir: string, prefix: string, payload: Awaited<ReturnType<typeof snapshot>>) {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(dir, prefix + stamp + "-" + randomUUID() + ".json");
  const tmp = file + ".part";
  const bytes = JSON.stringify(payload, null, 2);
  try {
    const handle = await fs.open(tmp, "wx", 0o600);
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if ((await fs.readFile(tmp, "utf8")) !== bytes) throw new Error("备份校验失败");
    await fs.rename(tmp, file);
    return file;
  } finally {
    await fs.unlink(tmp).catch(() => undefined);
  }
}

@Injectable()
export class BackupService {
  private readonly logger = new Logger(BackupService.name);
  private running = false;

  constructor(private readonly db: PrismaService) {}

  /** 全量导出：单 JSON，含全部业务表。字段名与 Prisma 一致，可直接回灌。 */
  async exportAll() {
    return this.db.$transaction((tx) => snapshot(tx), { timeout: 120_000 });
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
    if (!TABLES.some((key) => payload.data[key].length)) throw new Error("业务库为空，未轮换已有备份");
    // Never age out the last known backup for a snapshot that fails our own reference checks.
    planRestore(payload.data, payload.data, "replace");
    const filePath = await publish(dir, "lifeos-backup-", payload);
    const files = (await fs.readdir(dir))
      .filter((f) => /^lifeos-backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:-\d{3}Z-[a-f0-9-]{36})?\.json$/.test(f))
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

  @Post("preview")
  preview(@Body(new ZodPipe(RestoreDto)) body: z.infer<typeof RestoreDto>) {
    return this.processRestore(body, true);
  }

  @Post("restore")
  async restore(@Body(new ZodPipe(RestoreDto)) body: z.infer<typeof RestoreDto>) {
    const result = await this.processRestore(body, false);
    if (body.mode === "replace") clearRecycle();
    return result;
  }

  private processRestore(body: z.infer<typeof RestoreDto>, dryRun: boolean) {
    const replace = body.mode === "replace";
    if (body.checksum !== undefined && body.checksum !== checksum(body.data))
      throw new BadRequestException("备份校验失败，文件内容可能已损坏，未写入数据");
    if (!TABLES.some((key) => body.data[key].length)) throw new BadRequestException("备份为空，未修改任何数据");
    return this.db.$transaction(
      async (tx) => {
        const before = await snapshot(tx);
        const { rows, preview } = planRestore(before.data, body.data, body.mode);
        if (dryRun) return preview;
        if (body.token !== undefined && body.token !== preview.token)
          throw new ConflictException("预览后数据已变动，请重新选择文件核对");
        if (preview.remapped && !body.token) throw new ConflictException("编号冲突，请先预览并确认合并");
        let safetyFile: string | undefined;
        if (replace && preview.current) {
          planRestore(before.data, before.data, "replace");
          const paths = await tx.$queryRaw<{ name: string; file: string }[]>`PRAGMA database_list`;
          const file = paths.find((p) => p.name === "main")?.file;
          if (!file) throw new BadRequestException("无法确定安全副本目录，已取消替换");
          try {
            safetyFile = await publish(path.join(path.dirname(file), "before-restore"), "lifeos-before-", before);
          } catch {
            throw new BadRequestException("安全副本写入失败，已取消替换，请检查存储空间和目录权限");
          }
        }
        await applyPlan(tx, rows, replace);
        if (replace && body.checksum) {
          // SQLite may return rows in primary-key order even when parents were written first.
          const after = await snapshot(tx);
          const normalized = (data: typeof after.data) =>
            TABLES.map((key) =>
              data[key]
                .map((row) =>
                  JSON.stringify(
                    Object.keys(row)
                      .sort()
                      .map((k) => [k, row[k]]),
                  ),
                )
                .sort(),
            );
          if (JSON.stringify(normalized(after.data)) !== JSON.stringify(normalized(rows)))
            throw new ConflictException("恢复后内容与备份不一致，已回滚");
        }
        return { ok: true, ...preview, safetyFile };
      },
      { timeout: 120_000 },
    );
  }
}

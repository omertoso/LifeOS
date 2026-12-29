import { Interval } from "@nestjs/schedule";
import { validPreference, localDay, dayDiff, watchRules, watchDefaults, watchMatches } from "@lifeos/shared";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Post,
  ServiceUnavailableException,
} from "@nestjs/common";
import { readFileSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";

const packet = z.object({
  version: z.string().max(40),
  values: z
    .record(z.string(), z.unknown())
    .refine((v) => Object.entries(v).every(([k, x]) => validPreference(k, x)), "偏好格式无效"),
});
@Controller("planning/preferences")
export class PreferencesController {
  constructor(private readonly db: PrismaService) {}
  private async path() {
    const paths = await this.db.$queryRaw<{ name: string; file: string }[]>`PRAGMA database_list`;
    const path = paths.find((r) => r.name === "main")?.file;
    if (!path) throw new ServiceUnavailableException("当前存储不支持同步");
    return path + ".preferences.json";
  }
  private read(path: string) {
    try {
      return packet.parse(JSON.parse(readFileSync(path, "utf8")));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return { version: "", values: {} };
      throw new ServiceUnavailableException("偏好文件无法读取，已阻止覆盖");
    }
  }
  private latest: { at: string; version: string; rows: { id: string; count: number }[] } | null = null;
  @Interval(900000)
  async refreshAlerts() {
    const packet = await this.get();
    const config = packet.values["watch.v1"];
    if (!config || typeof config !== "object") {
      this.latest = null;
      return;
    }
    const settings = { ...watchDefaults, ...config };
    if (!watchRules.some((r) => settings[r.id] === true)) {
      this.latest = null;
      return;
    }
    const today = localDay();
    const [projects, notes, tasks] = await this.db.$transaction([
      this.db.project.findMany({
        where: { status: "active" },
        select: {
          status: true,
          createdAt: true,
          tasks: {
            where: { doneAt: { not: null } },
            orderBy: { doneAt: "desc" },
            take: 1,
            select: { doneAt: true },
          },
          milestones: {
            where: { doneAt: null, dueDay: { not: null } },
            orderBy: { dueDay: "asc" },
            take: 1,
            select: { dueDay: true },
          },
        },
      }),
      this.db.note.findMany({
        where: { tags: { contains: "工作台/" } },
        orderBy: { id: "desc" },
        select: { id: true, tags: true },
      }),
      this.db.task.findMany({
        where: { doneAt: null, subTasks: { none: {} }, incoming: { some: { before: { doneAt: null } } } },
        select: { id: true },
      }),
    ]);
    const source = {
      today,
      projects: projects.map((p) => ({
        status: p.status,
        attention: {
          idleDays: dayDiff(localDay(p.tasks[0]?.doneAt ?? p.createdAt), today),
          nextMilestone: p.milestones[0]?.dueDay ?? null,
        },
      })),
      tasks: tasks.map(() => ({ blocked: true, doneAt: null })),
      events: notes.map((n) => ({
        ...n,
        kind:
          n.tags
            ?.split(/[,，]/)
            .map((t) => t.trim())
            .find((t) => t.startsWith("工作台/"))
            ?.slice(4) ?? "",
      })),
    };
    this.latest = {
      version: packet.version,
      at: new Date().toISOString(),
      rows: watchMatches(source, settings).map((r) => ({ id: r.id, count: r.count(source, settings) })),
    };
  }
  @Get("alerts")
  async alerts() {
    if (!this.latest || this.latest.version !== (await this.get()).version) await this.refreshAlerts();
    return this.latest ?? { at: null, rows: [] };
  }
  @Get()
  async get() {
    return this.read(await this.path());
  }
  @Post()
  async save(@Body(new ZodPipe(packet)) input: z.infer<typeof packet>) {
    const data = { values: input.values, version: randomUUID() };
    const raw = JSON.stringify(data);
    if (Buffer.byteLength(raw) > 1000000) throw new BadRequestException("配置超过 1 MB");
    const path = await this.path();
    // Serialize competing writers through SQLite, without changing business rows.
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1`;
      if (this.read(path).version !== input.version) throw new ConflictException("另一设备刚更新了配置");
      const temp = path + "." + data.version;
      try {
        writeFileSync(temp, raw, { flag: "wx", mode: 0o600 });
        renameSync(temp, path);
      } catch {
        try {
          unlinkSync(temp);
        } catch {}
        throw new ServiceUnavailableException("配置写入失败，原文件已保留");
      }
      return data;
    });
  }
}

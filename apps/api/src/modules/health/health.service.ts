import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { pickPath } from "../monitors/monitors.service";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface HealthUpsert {
  weightKg?: number | null;
  exerciseMinutes?: number | null;
  exerciseKind?: string | null;
  sleepMinutes?: number | null;
  sleepWindow?: string | null;
  deepSleepPct?: number | null;
  morningPulse?: number | null;
  source?: string | null;
}

/** 克 → kg（一位小数），无值返回 null */
const gramsToKg = (g: number | null | undefined): number | null =>
  g == null ? null : Math.round(g / 10) / 100;

@Injectable()
export class HealthService {
  constructor(private readonly db: PrismaService) {}

  /** 近 N 天的记录（含今天），day 升序 */
  async logs(days = 90) {
    const rows = await this.db.healthLog.findMany({
      orderBy: { day: "desc" },
      take: Math.max(1, Math.min(400, days)),
    });
    return rows
      .reverse()
      .map((r) => ({ ...r, weightKg: gramsToKg(r.weightGrams) }));
  }

  /** 一天一条：有则更新（只动传入的字段），无则创建 */
  async upsert(day: string, dto: HealthUpsert) {
    if (!DAY_RE.test(day)) throw new NotFoundException(`日期格式应为 YYYY-MM-DD`);
    const data = {
      ...(dto.weightKg !== undefined ? { weightGrams: dto.weightKg == null ? null : Math.round(dto.weightKg * 1000) } : {}),
      ...(dto.exerciseMinutes !== undefined ? { exerciseMinutes: dto.exerciseMinutes } : {}),
      ...(dto.exerciseKind !== undefined ? { exerciseKind: dto.exerciseKind } : {}),
      ...(dto.sleepMinutes !== undefined ? { sleepMinutes: dto.sleepMinutes } : {}),
      ...(dto.sleepWindow !== undefined ? { sleepWindow: dto.sleepWindow } : {}),
      ...(dto.deepSleepPct !== undefined ? { deepSleepPct: dto.deepSleepPct } : {}),
      ...(dto.morningPulse !== undefined ? { morningPulse: dto.morningPulse } : {}),
      ...(dto.source !== undefined && dto.source !== null ? { source: dto.source } : {}),
    };
    const row = await this.db.healthLog.upsert({
      where: { day },
      update: data,
      create: { day, ...data },
    });
    return { ...row, weightKg: gramsToKg(row.weightGrams) };
  }

  /** 删除某天的记录（没有记录也算成功） */
  async remove(day: string) {
    if (!DAY_RE.test(day)) throw new NotFoundException(`日期格式应为 YYYY-MM-DD`);
    const res = await this.db.healthLog.deleteMany({ where: { day } });
    return { ok: true, deleted: res.count };
  }

  /** 数据源配置（单行，没有则建默认行） */
  async source() {
    const current = await this.db.healthSource.findFirst();
    if (current) return current;
    return this.db.healthSource.create({ data: {} });
  }

  async updateSource(dto: {
    url?: string | null;
    weightPath?: string | null;
    exercisePath?: string | null;
    sleepPath?: string | null;
    deepSleepPath?: string | null;
    morningPulsePath?: string | null;
    enabled?: boolean;
  }) {
    const current = await this.source();
    return this.db.healthSource.update({ where: { id: current.id }, data: dto });
  }

  /** 今天是否已经采集过（调度器用它去重：一天只自动采一次） */
  async dueToday(): Promise<boolean> {
    const src = await this.source();
    if (!src.enabled || !src.url) return false;
    if (!src.lastFetchedAt) return true;
    return src.lastFetchedAt.toISOString().slice(0, 10) !== new Date().toISOString().slice(0, 10);
  }

  /**
   * 抓取一次 JSON 源并把取到的字段合并进今天的记录（source=auto）。
   * 返回写入的字段数；全部字段都取不到时抛错。
   */
  async fetchOnce(): Promise<number> {
    const src = await this.source();
    if (!src.url) throw new Error("还没有配置数据源地址");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    let payload: unknown;
    try {
      const res = await fetch(src.url, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      payload = await res.json();
    } finally {
      clearTimeout(timer);
    }

    const num = (path: string | null): number | null => {
      if (!path) return null;
      const v = pickPath(payload, path);
      if (v == null) return null;
      const n = Number(v);
      return Number.isNaN(n) ? null : n;
    };

    const weightKg = num(src.weightPath);
    const exerciseMinutes = num(src.exercisePath);
    const sleepMinutes = num(src.sleepPath);
    const deepSleepPct = num(src.deepSleepPath);
    const morningPulse = num(src.morningPulsePath);
    const patch: HealthUpsert = {
      ...(weightKg != null ? { weightKg } : {}),
      ...(exerciseMinutes != null ? { exerciseMinutes } : {}),
      ...(sleepMinutes != null ? { sleepMinutes } : {}),
      ...(deepSleepPct != null ? { deepSleepPct } : {}),
      ...(morningPulse != null ? { morningPulse } : {}),
    };
    const written = Object.keys(patch).length;
    if (written === 0) throw new Error("五个取值路径都没有取到数字");

    const today = new Date();
    const y = today.getFullYear();
    const m = String(today.getMonth() + 1).padStart(2, "0");
    const d = String(today.getDate()).padStart(2, "0");
    await this.upsert(`${y}-${m}-${d}`, { ...patch, source: "auto" });

    await this.db.healthSource.update({
      where: { id: src.id },
      data: { lastFetchedAt: new Date(), lastError: null },
    });
    return written;
  }

  /** 记录采集失败原因（调度器调用） */
  async markFetchError(message: string): Promise<void> {
    const src = await this.source();
    await this.db.healthSource
      .update({ where: { id: src.id }, data: { lastFetchedAt: new Date(), lastError: message.slice(0, 300) } })
      .catch(() => undefined);
  }
}

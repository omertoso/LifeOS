import { Body, Controller, Delete, Get, Param, Put, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { EXERCISE_KINDS } from "@lifeos/shared";
import { ZodPipe } from "../../common/zod.pipe";
import { HealthService } from "./health.service";

const UpsertDto = z.object({
  weightKg: z.number().min(20).max(400).nullish(),
  exerciseMinutes: z.number().int().min(0).max(1440).nullish(),
  exerciseKind: z.enum(EXERCISE_KINDS).nullish(),
  sleepMinutes: z.number().int().min(0).max(1440).nullish(),
  sleepWindow: z.string().max(40).nullish(),
  deepSleepPct: z.number().int().min(0).max(100).nullish(),
  morningPulse: z.number().int().min(30).max(250).nullish(),
});

const SourceDto = z.object({
  url: z.string().url("要填一个合法的 http(s) 地址").nullish(),
  weightPath: z.string().max(80).nullish(),
  exercisePath: z.string().max(80).nullish(),
  sleepPath: z.string().max(80).nullish(),
  deepSleepPath: z.string().max(80).nullish(),
  morningPulsePath: z.string().max(80).nullish(),
  enabled: z.boolean().optional(),
});

@Controller("health")
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /** 近 N 天记录（day 升序，含今天） */
  @Get()
  async logs(@Query("days") days?: string) {
    const n = Number(days);
    return this.health.logs(Number.isFinite(n) && n > 0 ? n : 90);
  }

  // 注意：静态路由必须写在 @Put(":day") 之前，否则 "source" 会被当成 day 参数

  @Get("source")
  source() {
    return this.health.source();
  }

  @Put("source")
  updateSource(@Body(new ZodPipe(SourceDto)) dto: z.infer<typeof SourceDto>) {
    return this.health.updateSource(dto);
  }

  /** 手动触发一次采集 */
  @Post("fetch")
  async fetchNow() {
    const written = await this.health.fetchOnce();
    return { ok: true, written };
  }

  /** 一天一条 upsert：PUT /health/2026-12-01 */
  @Put(":day")
  async upsert(@Param("day") day: string, @Body(new ZodPipe(UpsertDto)) dto: z.infer<typeof UpsertDto>) {
    return this.health.upsert(day, dto);
  }

  /** 删除某天的记录 */
  @Delete(":day")
  async remove(@Param("day") day: string) {
    return this.health.remove(day);
  }
}

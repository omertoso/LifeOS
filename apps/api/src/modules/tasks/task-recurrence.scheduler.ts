import { Injectable, Logger } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { dayDiff, localDay } from "@lifeos/shared";
import type { TaskRecurrence } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";

function occurrence(rule: TaskRecurrence, offset: number): string {
  if (!offset) return rule.nextDay;
  const [year, month, day] = rule.nextDay.split("-").map(Number) as [number, number, number];
  const current = new Date(Date.UTC(year, month - 1, day));
  if (rule.cadence === "daily") current.setUTCDate(current.getUTCDate() + offset * rule.interval);
  else if (rule.cadence === "weekly") current.setUTCDate(current.getUTCDate() + offset * 7 * rule.interval);
  else {
    const targetFirst = new Date(Date.UTC(year, month - 1 + offset * rule.interval, 1));
    const lastDay = new Date(Date.UTC(targetFirst.getUTCFullYear(), targetFirst.getUTCMonth() + 1, 0)).getUTCDate();
    targetFirst.setUTCDate(Math.min(rule.anchorDay, lastDay));
    return `${targetFirst.getUTCFullYear()}-${String(targetFirst.getUTCMonth() + 1).padStart(2, "0")}-${String(targetFirst.getUTCDate()).padStart(2, "0")}`;
  }
  return `${current.getUTCFullYear()}-${String(current.getUTCMonth() + 1).padStart(2, "0")}-${String(current.getUTCDate()).padStart(2, "0")}`;
}

function elapsedOccurrences(rule: TaskRecurrence, today: string) {
  if (rule.cadence === "daily" || rule.cadence === "weekly") {
    return Math.floor(dayDiff(rule.nextDay, today) / (rule.interval * (rule.cadence === "weekly" ? 7 : 1)));
  }
  const months = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
  const estimate = Math.floor((months(today) - months(rule.nextDay)) / rule.interval);
  return occurrence(rule, estimate) <= today ? estimate : estimate - 1;
}

@Injectable()
export class TaskRecurrenceScheduler {
  private readonly logger = new Logger(TaskRecurrenceScheduler.name);
  private running = false;

  constructor(private readonly db: PrismaService) {}

  /** 每分钟补齐到今天为止应生成的任务；创建与推进规则放在同一事务中。 */
  @Interval(60_000)
  async tick(now = new Date()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const today = localDay(now);
      const due = await this.db.taskRecurrence.findMany({
        where: {
          active: true, nextDay: { lte: today },
          OR: [{ projectId: null }, { project: { status: { not: "archived" } } }],
        },
        orderBy: [{ nextDay: "asc" }, { id: "asc" }],
        take: 100,
      });
      for (const item of due) {
        await this.db.$transaction(async (tx) => {
          const rule = await tx.taskRecurrence.findUnique({ where: { id: item.id }, include: { project: { select: { status: true } } } });
          if (!rule?.active || rule.nextDay > today || rule.project?.status === "archived") return;
          const last = elapsedOccurrences(rule, today);
          const next = rule.catchUp === "all" ? Math.min(last + 1, 60) : last + 1;
          const days = rule.catchUp === "all"
            ? Array.from({ length: next }, (_, index) => occurrence(rule, index))
            : [occurrence(rule, last)].filter(day => rule.catchUp === "latest" || day === today);
          if (days.length) await tx.task.createMany({
            data: days.map(dueDay => ({
              title: rule.title, notes: rule.notes, priority: rule.priority, tag: rule.tag,
              dueDay, projectId: rule.projectId, milestoneId: rule.milestoneId,
            })),
          });
          await tx.taskRecurrence.update({ where: { id: rule.id }, data: { nextDay: occurrence(rule, next) } });
        });
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error(`Recurring task generation failed: ${reason}`);
    } finally {
      this.running = false;
    }
  }
}

import { Injectable, Logger } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { localDay } from "@lifeos/shared";
import { PrismaService } from "../../prisma/prisma.service";

function nextDay(rule: { nextDay: string; cadence: string; interval: number; anchorDay: number }): string {
  const [year, month, day] = rule.nextDay.split("-").map(Number) as [number, number, number];
  const current = new Date(Date.UTC(year, month - 1, day));
  if (rule.cadence === "daily") current.setUTCDate(current.getUTCDate() + rule.interval);
  else if (rule.cadence === "weekly") current.setUTCDate(current.getUTCDate() + 7 * rule.interval);
  else {
    const targetFirst = new Date(Date.UTC(year, month - 1 + rule.interval, 1));
    const lastDay = new Date(Date.UTC(targetFirst.getUTCFullYear(), targetFirst.getUTCMonth() + 1, 0)).getUTCDate();
    targetFirst.setUTCDate(Math.min(rule.anchorDay, lastDay));
    return `${targetFirst.getUTCFullYear()}-${String(targetFirst.getUTCMonth() + 1).padStart(2, "0")}-${String(targetFirst.getUTCDate()).padStart(2, "0")}`;
  }
  return `${current.getUTCFullYear()}-${String(current.getUTCMonth() + 1).padStart(2, "0")}-${String(current.getUTCDate()).padStart(2, "0")}`;
}

@Injectable()
export class TaskRecurrenceScheduler {
  private readonly logger = new Logger(TaskRecurrenceScheduler.name);
  private running = false;

  constructor(private readonly db: PrismaService) {}

  /** 每分钟补齐到今天为止应生成的任务；创建与推进规则放在同一事务中。 */
  @Interval(60_000)
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const today = localDay();
      const due = await this.db.taskRecurrence.findMany({ where: { active: true, nextDay: { lte: today } }, take: 100 });
      for (const item of due) {
        await this.db.$transaction(async (tx) => {
          let rule = await tx.taskRecurrence.findUnique({ where: { id: item.id } });
          let created = 0;
          while (rule?.active && rule.nextDay <= today && created < 60) {
            await tx.task.create({
              data: {
                title: rule.title,
                notes: rule.notes,
                priority: rule.priority,
                tag: rule.tag,
                dueDay: rule.nextDay,
                projectId: rule.projectId,
                milestoneId: rule.milestoneId,
              },
            });
            const following = nextDay(rule);
            rule = await tx.taskRecurrence.update({ where: { id: rule.id }, data: { nextDay: following } });
            created++;
          }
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

import {outcomeIds} from "../goals/outcomes";
import {activeProjectSteps} from "../projects/next-task";
import { reminderWindow } from "../renewals/reminder";
import type { Task } from "@prisma/client";
import { Controller, Get, Logger, Query } from "@nestjs/common";
import { HEALTH_GOALS, centsToYuan, dayDiff, daysToBirthday, firstDayOfMonth, goalFraction, localDay, localMonth } from "@lifeos/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { MonitorsService } from "../monitors/monitors.service";
import { activeBlockers } from "../tasks/dependencies";
import { visiblePausedDeadlines } from "../projects/pause";
import { savedCompletionParents } from "../tasks/hierarchy-completion";

/** 今日的任务、习惯和各辅助面板。 */
@Controller("overview")
export class OverviewController {
  private readonly logger = new Logger(OverviewController.name);
  constructor(
    private readonly db: PrismaService,
    private readonly monitors: MonitorsService,
  ) {}

  @Get("monitors")
  async monitorSummary() {
    const [alerts, activeCount] = await Promise.all([
      this.monitors.buyAlerts(),
      this.db.monitorItem.count({ where: { status: "active" } }),
    ]);
    return { alerts, activeCount };
  }

  @Get("today")
  async today(
    @Query("includeMonitors") includeMonitors?: string,
    @Query("includeContacts") includeContacts?: string,
    @Query("view") view?: string,
  ) {
    const today = localDay();
    const todayStart = new Date(`${today}T00:00:00`);
    const paused = await visiblePausedDeadlines(this.db);

    const [openTasks, dueToday, openCount, doneToday, overdueCount, habits] =
      await Promise.all([
        // 先在全体待办中排序，避免大量旧任务挤掉今天的计划。
        this.db.$queryRaw<Task[]>`
          SELECT Task.*, (SELECT e.sourceId FROM EntityLink e
            WHERE e.targetType='task' AND e.targetId=Task.id AND e.sourceType='note'
              AND e.relation GLOB 'learning_schedule/*' LIMIT 1) AS questionId,
            (SELECT e.sourceId FROM EntityLink e WHERE e.targetType='task' AND e.targetId=Task.id
              AND e.sourceType='note' AND e.relation='trial_check' LIMIT 1) AS trialId
          FROM Task WHERE doneAt IS NULL
          AND (projectId IS NULL OR projectId IN (SELECT id FROM Project WHERE status IN ('active', 'idea'))
            OR (dueDay <= ${today} AND EXISTS (
              SELECT 1 FROM EntityLink l JOIN Project p ON p.id = l.sourceId
              WHERE p.status = 'paused' AND l.relation = 'paused_due'
                AND l.sourceType = 'project' AND l.targetType = 'task'
                AND l.sourceId = Task.projectId AND l.targetId = Task.id
            )))
          ORDER BY CASE WHEN dueDay = ${today} THEN 0 WHEN dueDay < ${today} THEN 1
                        WHEN dueDay IS NOT NULL THEN 2 ELSE 3 END,
                   CASE WHEN dueDay = ${today} AND startMinute IS NOT NULL THEN 0 ELSE 1 END,
                   CASE WHEN dueDay = ${today} THEN startMinute END,
                   CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END,
                   dueDay, createdAt DESC, id DESC
          LIMIT 8`,
        this.db.task.count({where: { doneAt: null, dueDay: today, OR: [
          {projectId:null},{project:{status:{in:["active","idea"]}}},{id:{in:paused}},
        ] }}),
        this.db.task.count({ where: { doneAt: null } }),
        this.db.task.count({ where: { doneAt: { gte: todayStart } } }),
        this.db.task.count({ where: { doneAt: null, dueDay: { lt: today, not: null } } }),
        this.db.habit.findMany({
          where: { archived: false },
          orderBy: [{ sortOrder: "asc" }, { id: "desc" }],
          include: { checks: { where: { day: { gte: today } } } },
        }),
      ]);

    const habitItems = habits.map((h) => ({
      id: h.id,
      name: h.name,
      emoji: h.emoji,
      accent: h.accent,
      cadence: h.cadence,
      weeklyGoal: h.weeklyGoal,
      checkedToday: h.checks.length > 0,
    }));
    const habitsDone = habitItems.filter((h) => h.checkedToday).length;
    const taskIds = openTasks.map(task => task.id);
    const [blockers, completedParents] = await Promise.all([
      activeBlockers(this.db, taskIds), savedCompletionParents(this.db, taskIds),
    ]);

    const core = {
      tasks: { dueToday, openCount, doneToday, overdueCount, topOpen: openTasks.map(task => ({
        ...task, blockedBy: blockers.get(task.id) ?? [], completedParents: completedParents.get(task.id) ?? [],
      })) },
      habits: { total: habitItems.length, doneToday: habitsDone, items: habitItems },
    };
    if (view === "core") return core;

    const [ledger, diary, goals, monitors, lifeos, health, contacts] = await Promise.all([
      this.ledger(), this.diary(), this.goals(),
      includeMonitors === "0" ? { alerts: [], activeCount: 0 } : this.monitorSummary().catch((error: unknown) => {
        this.logger.warn("无法载入今日监控摘要", error instanceof Error ? error.stack : undefined);
        return { alerts: [], activeCount: 0, unavailable: true };
      }),
      this.lifeos(), this.health(), this.contacts(includeContacts),
    ]);
    return { ...core, ledger, diary, goals, monitors, lifeos, health, contacts };
  }

  @Get("ledger")
  async ledger() {
    const month = localMonth();
    const [monthSums, todayEntries] = await Promise.all([
      this.db.ledgerEntry.groupBy({
        by: ["kind"],
        where: { spentOn: { gte: firstDayOfMonth(month), lt: monthEnd(month) } },
        _sum: { cents: true },
      }),
      this.db.ledgerEntry.findMany({ where: { spentOn: localDay(), kind: "expense" }, select: { cents: true } }),
    ]);
    return {
      monthExpenseYuan: centsToYuan(monthSums.find(g => g.kind === "expense")?._sum.cents ?? 0),
      monthIncomeYuan: centsToYuan(monthSums.find(g => g.kind === "income")?._sum.cents ?? 0),
      todayExpenseYuan: centsToYuan(sum(todayEntries.map(e => e.cents))),
    };
  }

  @Get("goals")
  async goals() {
    const [activeGoals, manual] = await Promise.all([
      this.db.goal.findMany({ where: { stage: "active" }, orderBy: { id: "desc" } }),
      outcomeIds(this.db),
    ]);
    return activeGoals.map(g => ({
      id: g.id,
      title: g.objective ? g.objective + " · " + g.title : g.title,
      requiresEvidence: manual.has(g.id),
      current: g.progressValue,
      target: g.targetValue,
      baseline: g.baseline,
      precision: g.precision,
      unit: g.unit,
      deadline: g.deadline,
      percent: Math.round(goalFraction(g.progressValue, g.targetValue, g.baseline) * 100),
    }));
  }

  @Get("lifeos")
  async lifeos() {
    const today = localDay();
    const [renewals, inboxNotes, projects] = await Promise.all([
      this.db.renewal.findMany({ where: { completedAt: null, dueDay: { gte: today } }, orderBy: { dueDay: "asc" } }),
      this.db.note.count({ where: { inbox: true } }),
      activeProjectSteps(this.db),
    ]);
    return {
      renewalsExpiring: renewals.filter(r => reminderWindow(today, r).expiring)
        .map(r => ({ id: r.id, name: r.name, category: r.category, dueDay: r.dueDay })),
      inboxNotes,
      projects,
    };
  }

  @Get("health")
  async health() {
    const today = localDay();
    const [log, week] = await Promise.all([
      this.db.healthLog.findUnique({ where: { day: today } }),
      this.db.healthLog.aggregate({
        where: { day: { gte: mondayOf(today), lte: today } },
        _sum: { exerciseMinutes: true },
        _count: { _all: true },
      }),
    ]);
    return {
      today: log ? {
        weightKg: log.weightGrams == null ? null : Math.round(log.weightGrams / 10) / 100,
        exerciseMinutes: log.exerciseMinutes, exerciseKind: log.exerciseKind, sleepMinutes: log.sleepMinutes,
      } : null,
      weekExerciseMinutes: week._sum.exerciseMinutes ?? 0,
      weekExerciseGoal: HEALTH_GOALS.weeklyExerciseMinutes,
      loggedDays: week._count._all,
    };
  }

  private async diary() {
    const entry = await this.db.diaryEntry.findFirst({ orderBy: [{ day: "desc" }, { id: "desc" }] });
    return entry ? { id: entry.id, day: entry.day, mood: entry.mood, heading: entry.heading, body: entry.body.slice(0, 120) } : null;
  }

  private async contacts(includeContacts?: string) {
    const today = localDay();
    // 联系人提醒：14 天内生日 + 逾期未联系（与 /contacts/reminders 同一套判定）
    // 只拉有生日或有期望频率的行，其余联系人无需参与计算
    const contactRows = includeContacts === "0" ? [] : await this.db.contact.findMany({
      where: { OR: [{ birthday: { not: null } }, { contactFreqDays: { not: null } }] },
      select: { id: true, name: true, birthday: true, contactFreqDays: true, lastContactDay: true,
        interactions: { orderBy: [{ day: "desc" }, { id: "desc" }], take: 1, select: { day: true } } },
    });
    const contactBirthdays: { id: number; name: string; daysLeft: number }[] = [];
    const contactOverdue: { id: number; name: string; daysSinceContact: number | null }[] = [];
    for (const c of contactRows) {
      const left = daysToBirthday(c.birthday, today);
      if (left != null && left <= 14) {
        contactBirthdays.push({ id: c.id, name: c.name, daysLeft: left });
      }
      const lastDay = c.interactions[0]?.day ?? c.lastContactDay ?? null;
      const since = lastDay ? dayDiff(lastDay, today) : null;
      if (c.contactFreqDays != null && (since == null || since >= c.contactFreqDays)) {
        contactOverdue.push({ id: c.id, name: c.name, daysSinceContact: since });
      }
    }
    contactBirthdays.sort((a, b) => a.daysLeft - b.daysLeft);
    contactOverdue.sort((a, b) => (b.daysSinceContact ?? 9999) - (a.daysSinceContact ?? 9999));

    return { birthdays: contactBirthdays, overdue: contactOverdue };
  }
}

/** 本地时区该周周一 */
function mondayOf(day: string): string {
  const d = new Date(`${day}T00:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

function monthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(y, m, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

function sum(values: number[]): number {
  return values.reduce((acc, v) => acc + v, 0);
}

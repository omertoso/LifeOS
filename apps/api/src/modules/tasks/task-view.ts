import { Prisma, type TaskRecurrence } from "@prisma/client";
import { recurrenceLabel, sameRecurrenceRule, type RecurrenceRule } from "@lifeos/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { ruleFromRow } from "./recurrence";

/** 任务列表/详情统一带上的关联与子任务，前端据此渲染层级信息（项目 / 里程碑 / 上级 / 子任务进度 / 循环规则） */
export const TASK_INCLUDE = {
  project: { select: { id: true, name: true, status: true } },
  milestone: { select: { id: true, title: true } },
  parent: { select: { id: true, title: true } },
  recurrence: true,
  subTasks: { select: { id: true, doneAt: true } },
} as const;

export type TaskRow = Prisma.TaskGetPayload<{ include: typeof TASK_INCLUDE }>;

/** 把子任务列表折成计数，避免响应体随子任务数膨胀；循环规则转成前端直接可用的形状 */
export function shapeTask(t: TaskRow) {
  const { subTasks, recurrence, ...rest } = t;
  const rule = recurrence ? ruleFromRow(recurrence) : null;
  return {
    ...rest,
    recurrence: rule,
    recurrenceLabel: rule ? recurrenceLabel(rule) : null,
    subTotal: subTasks.length,
    subDone: subTasks.filter((s) => s.doneAt).length,
  };
}

export type TaskView = ReturnType<typeof shapeTask>;

/** 循环规则是否与原规则一致（用于判断 PATCH 时是否需要重排下一次执行日） */
export function hasSameRule(rule: RecurrenceRule, row: { recurrence: TaskRecurrence | null }): boolean {
  if (!row.recurrence) return false;
  return sameRecurrenceRule(rule, ruleFromRow(row.recurrence));
}

export async function findTaskView(db: PrismaService, id: number): Promise<TaskView | null> {
  const row = await db.task.findUnique({ where: { id }, include: TASK_INCLUDE });
  return row ? shapeTask(row) : null;
}

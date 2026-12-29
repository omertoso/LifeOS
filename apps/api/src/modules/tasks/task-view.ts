import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { activeBlockers } from "./dependencies";
import { completionExceptions } from "./hierarchy-completion";

/** 任务列表/详情统一带上的关联与子任务，前端据此渲染层级信息（项目 / 里程碑 / 上级 / 子任务进度） */
export const TASK_INCLUDE = {
  project: { select: { id: true, name: true, status: true } },
  milestone: { select: { id: true, title: true } },
  parent: { select: { id: true, title: true } },
  subTasks: { select: { id: true, doneAt: true } },
} as const;

export type TaskRow = Prisma.TaskGetPayload<{ include: typeof TASK_INCLUDE }>;

/** 把子任务列表折成计数，避免响应体随子任务数膨胀 */
export function shapeTask(t: TaskRow) {
  const { subTasks, ...rest } = t;
  return {
    ...rest,
    subTotal: subTasks.length,
    subDone: subTasks.filter((s) => s.doneAt).length,
  };
}

export type TaskView = ReturnType<typeof shapeTask> & {
  blockedBy: { id: number; title: string }[];
  completedWithOpenChildren: boolean;
};

export async function findTaskView(db: PrismaService, id: number): Promise<TaskView | null> {
  const row = await db.task.findUnique({ where: { id }, include: TASK_INCLUDE });
  if (!row) return null;
  const blockedBy = row.doneAt ? [] : (await activeBlockers(db, [row.id])).get(row.id) ?? [];
  const completedWithOpenChildren = Boolean(row.doneAt && (await completionExceptions(db, [row.id])).has(row.id));
  return { ...shapeTask(row), blockedBy, completedWithOpenChildren };
}

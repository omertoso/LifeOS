import { assertTaskTree } from "../tasks/restore-validation";
import { assertDependencies, taskEdges } from "../tasks/dependencies";
import { ConflictException, Controller, Get, NotFoundException, Param, Post } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../../prisma/prisma.service";
import { reopenAncestors, completionExceptions, completedAncestors } from "../tasks/hierarchy-completion";
import { taskRemovalOptions } from "../tasks/removal-options";

type Tx = Prisma.TransactionClient;
type Undo = (client: Tx) => Promise<void>;
const labels = {
  project: "项目",
  task: "任务",
  goal: "目标",
  note: "笔记",
  diary: "日记",
  habit: "习惯",
  ledger: "账目",
  lead: "线索",
  renewal: "提醒",
  contact: "联系人",
  event: "日历",
};
type Kind = keyof typeof labels;
// Retain no deleted data on disk. The undo operation and all reference checks run in one transaction.
const bin = new Map<string, { title: string; label: string; expires: number; undo: Undo }>();
const ttl = 30 * 60 * 1000;
export function clearRecycle() {
  bin.clear();
}
const conflict = () => new ConflictException("关联数据已变更，无法安全恢复。请先恢复依赖项。");

export async function projectRemovalImpact(tx: Tx, projectId: number) {
  const where = { projectId };
  const [cycles, snapshots, milestones, tasks, dependencies, notes, ledger, events, recurrences, leads] = await Promise.all([
    tx.cycle.count({ where }),
    tx.cycle.count({ where: { ...where, snapshot: { not: null } } }),
    tx.milestone.count({ where }),
    tx.task.count({ where }),
    tx.taskDependency.count({ where: { OR: [{ before: where }, { after: where }] } }),
    tx.entityLink.count({ where: { OR: [
      { sourceType: "project", sourceId: projectId, targetType: "note" },
      { targetType: "project", targetId: projectId, sourceType: "note" },
    ] } }),
    tx.ledgerEntry.count({ where }),
    tx.calendarEvent.count({ where }),
    tx.taskRecurrence.count({ where }),
    tx.lead.count({ where }),
  ]);
  const impact = { cycles, snapshots, milestones, tasks, dependencies, notes, ledger, events, recurrences, leads };
  return { ...impact, version: Object.values(impact).join(".") };
}
async function projectSnapshot(tx: Tx, id: number) {
  const where = { projectId: id };
  const [cycles, milestones, tasks, entries, events, repeats, leads, dependencies] = await Promise.all([
    tx.cycle.findMany({ where }),
    tx.milestone.findMany({ where }),
    tx.task.findMany({ where, select: { id: true, parentId: true, cycleId: true, milestoneId: true } }),
    tx.ledgerEntry.findMany({ where, select: { id: true } }),
    tx.calendarEvent.findMany({ where, select: { id: true } }),
    tx.taskRecurrence.findMany({ where, select: { id: true, milestoneId: true } }),
    tx.lead.findMany({ where, select: { id: true } }),
    tx.taskDependency.findMany({ where: { OR: [{ before: where }, { after: where }] } }),
  ]);
  await tx.task.updateMany({ where, data: { projectId: null, milestoneId: null, cycleId: null } });
  if (dependencies.length) await tx.taskDependency.createMany({ data: dependencies });
  await tx.ledgerEntry.updateMany({ where, data: { projectId: null } });
  await tx.milestone.deleteMany({ where });
  const row = await tx.project.delete({ where: { id } });
  const undo: Undo = async (db) => {
    const taskIds = tasks.map(t => t.id);
    const currentDependencies = await db.taskDependency.findMany({
      where: { OR: [{ beforeId: { in: taskIds } }, { afterId: { in: taskIds } }] },
    });
    const original = new Set(dependencies.map(edge => `${edge.beforeId}:${edge.afterId}`));
    if (currentDependencies.length !== original.size ||
        currentDependencies.some(edge => !original.has(`${edge.beforeId}:${edge.afterId}`))) throw conflict();
    await db.project.create({ data: row });
    for (const c of cycles) await db.cycle.create({ data: c });
    for (const m of milestones) await db.milestone.create({ data: { ...m, predecessorId: null } });
    for (const m of milestones)
      if (m.predecessorId)
        await db.milestone.update({ where: { id: m.id }, data: { predecessorId: m.predecessorId } });
    for (const t of tasks)
      if (
        !(
          await db.task.updateMany({
            where: { id: t.id, projectId: null, milestoneId: null, cycleId: null, parentId: t.parentId },
            data: { projectId: id, milestoneId: t.milestoneId, cycleId: t.cycleId },
          })
        ).count
      )
        throw conflict();
    if (dependencies.length) await db.taskDependency.createMany({ data: dependencies });
    for (const r of repeats)
      if (
        !(
          await db.taskRecurrence.updateMany({
            where: { id: r.id, projectId: null, milestoneId: null },
            data: { projectId: id, milestoneId: r.milestoneId },
          })
        ).count
      )
        throw conflict();
    const reattach = (rows: { id: number }[]) => ({
      where: { id: { in: rows.map((r) => r.id) }, projectId: null },
      data: { projectId: id },
    });
    if ((await db.ledgerEntry.updateMany(reattach(entries))).count !== entries.length) throw conflict();
    if ((await db.calendarEvent.updateMany(reattach(events))).count !== events.length) throw conflict();
    if ((await db.lead.updateMany(reattach(leads))).count !== leads.length) throw conflict();
  };
  return { title: row.name, undo };
}
async function snapshot(tx: Tx, kind: Kind, id: number, parentId: number | null): Promise<{ title: string; undo: Undo }> {
  const where = { id };
  switch (kind) {
    case "project":
      return projectSnapshot(tx, id);
    case "task": {
      const children = await tx.task.findMany({ where: { parentId: id }, select: { id: true, doneAt: true } });
      const deps = await tx.taskDependency.findMany({ where: { OR: [{ beforeId: id }, { afterId: id }] } });
      const completed = (await completedAncestors(tx, [id])).map(t => t.id);
      const exceptions = await completionExceptions(tx, [id, ...completed]);
      const t = await tx.task.delete({ where });
      if (parentId !== null) {
        await tx.task.updateMany({ where: { id: { in: children.map(child => child.id) } }, data: { parentId } });
        await reopenAncestors(tx, children.filter(child => !child.doneAt).map(child => child.id));
      }
      return {
        title: t.title,
        undo: async (db) => {
          if (
            t.parentId &&
            !(await db.task.findFirst({
              where: { id: t.parentId, projectId: t.projectId, milestoneId: t.milestoneId },
            }))
          )
            throw conflict();
          await db.task.create({ data: t });
          const result = await db.task.updateMany({
            where: {
              id: { in: children.map((c) => c.id) },
              parentId,
              projectId: t.projectId,
              milestoneId: t.milestoneId,
            },
            data: { parentId: id },
          });
          if (result.count !== children.length) throw conflict();
          // Preserve explicitly accepted exceptions, but never create a new one on undo.
          const ancestors = await completedAncestors(db, [id]);
          const after = await completionExceptions(db, [id, ...ancestors.map(a => a.id)]);
          for (const parent of after) if (!exceptions.has(parent)) throw conflict();
          for (const dep of deps) await db.taskDependency.create({ data: dep });
        },
      };
    }
    case "goal": {
      const history = await tx.goalProgress.findMany({ where: { goalId: id } });
      const row = await tx.goal.delete({ where });
      return {
        title: row.title,
        undo: async (db) => {
          await db.goal.create({ data: row });
          for (const p of history) await db.goalProgress.create({ data: p });
        },
      };
    }
    case "habit": {
      const checks = await tx.habitCheck.findMany({ where: { habitId: id } });
      const row = await tx.habit.delete({ where });
      return {
        title: row.name,
        undo: async (db) => {
          await db.habit.create({ data: row });
          for (const c of checks) await db.habitCheck.create({ data: c });
        },
      };
    }
    case "contact": {
      const interactions = await tx.contactInteraction.findMany({ where: { contactId: id } });
      const row = await tx.contact.delete({ where });
      return {
        title: row.name,
        undo: async (db) => {
          await db.contact.create({ data: row });
          for (const i of interactions) await db.contactInteraction.create({ data: i });
        },
      };
    }
    case "diary": {
      const row = await tx.diaryEntry.delete({ where });
      return {
        title: row.heading || row.day,
        undo: async (db) => {
          await db.diaryEntry.create({ data: row });
        },
      };
    }
    case "note": {
      const row = await tx.note.delete({ where });
      return {
        title: row.title,
        undo: async (db) => {
          await db.note.create({ data: row });
        },
      };
    }
    case "lead": {
      const row = await tx.lead.delete({ where });
      return {
        title: row.name,
        undo: async (db) => {
          await db.lead.create({ data: row });
        },
      };
    }
    case "renewal": {
      const row = await tx.renewal.delete({ where });
      return {
        title: row.name,
        undo: async (db) => {
          await db.renewal.create({ data: row });
        },
      };
    }
    case "ledger": {
      const row = await tx.ledgerEntry.delete({ where });
      return {
        title: row.category,
        undo: async (db) => {
          await db.ledgerEntry.create({ data: row });
        },
      };
    }
    case "event": {
      const row = await tx.calendarEvent.delete({ where });
      return {
        title: row.title,
        undo: async (db) => {
          await db.calendarEvent.create({ data: row });
        },
      };
    }
  }
}
export async function recycle(db: PrismaService, kind: Kind, id: number, options?: {
  expectedImpact?: string;
  reparent?: { expected: string; parentId: number | null };
}) {
  const saved = await db.$transaction(async (tx) => {
    if (kind === "project" && options?.expectedImpact !== undefined) {
      const current = await projectRemovalImpact(tx, id);
      if (current.version !== options.expectedImpact) throw new ConflictException("项目的关联数量已变更，请重新核对");
    }
    if (kind === "task" && options?.reparent) {
      const current = await taskRemovalOptions(tx, id);
      const { expected, parentId } = options.reparent;
      if (current.expected !== expected || (parentId !== null && !current.options.some(task => task.id === parentId))) {
        throw new ConflictException("任务或上级已变化，请重新核对");
      }
    }
    const where = {
      OR: [
        { sourceType: kind, sourceId: id },
        { targetType: kind, targetId: id },
      ],
    };
    const links = await tx.entityLink.findMany({ where });
    if(kind==="note" && links.some(l=>["outcome_plan","outcome_confirm"].includes(l.relation)))
      throw new ConflictException("成果标准和确认记录随目标保留");
    if (links.length) await tx.entityLink.deleteMany({ where });
    const item = await snapshot(tx, kind, id, options?.reparent?.parentId ?? null);
    const undo: Undo = async (client) => {
      await item.undo(client);
      for (const link of links) {
        const out = link.sourceType === kind && link.sourceId === id;
        const type = out ? link.targetType : link.sourceType;
        const ref = { id: out ? link.targetId : link.sourceId };
        const found =
          type === "goal"
            ? await client.goal.count({ where: ref })
            : type === "note"
              ? await client.note.count({ where: ref })
              : type === "task"
                ? await client.task.count({ where: ref })
                : type === "contact"
                  ? await client.contact.count({ where: ref })
                  : await client.project.count({ where: ref });
        if (!found) throw conflict();
        await client.entityLink.create({ data: link });
      }
      if (kind === "task" || kind === "project") {
        assertTaskTree(await client.task.findMany({ select: { id: true, parentId: true, projectId: true } }));
        assertDependencies([], await taskEdges(client));
      }
    };
    return { title: item.title, undo };
  });
  const token = randomUUID();
  if (bin.size >= 50) bin.delete(bin.keys().next().value!);
  bin.set(token, { ...saved, label: labels[kind], expires: Date.now() + ttl });
  setTimeout(() => bin.delete(token), ttl).unref();
  return { ok: true, undoToken: token };
}
@Controller("recycle")
export class RecycleController {
  constructor(private readonly db: PrismaService) {}
  @Get()
  list() {
    return [...bin].reverse().map(([token, { title, label, expires }]) => ({ token, title, label, expires }));
  }
  @Post(":token")
  async restore(@Param("token") token: string) {
    const entry = bin.get(token);
    if (!entry || entry.expires <= Date.now()) throw new NotFoundException("恢复期限已过或记录已恢复");
    try {
      await this.db.$transaction(
        async (tx) => {
          if (!bin.has(token)) throw conflict();
          await entry.undo(tx);
        },
        { timeout: 20000 },
      );
    } catch {
      throw conflict();
    }
    bin.delete(token);
    return { ok: true };
  }
}

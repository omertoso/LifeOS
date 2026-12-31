import { Body, ConflictException, Controller, Param, Post } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";
import { assertCanComplete, completedAncestors } from "./hierarchy-completion";
const change = z
  .object({
    ids: z.array(z.number().int().positive()).min(1).max(200),
    priority: z.enum(["high", "normal", "low"]).optional(),
    stage: z.enum(["todo", "doing"]).optional(),
    done: z.boolean().optional(),
  })
  .refine((x) => x.priority !== undefined || x.stage !== undefined || x.done !== undefined);
const fields = { id: true, doneAt: true, stage: true, priority: true, updatedAt: true };
type Row = { id: number; doneAt: Date | null; stage: string; priority: string; updatedAt: Date };
const conflict = () => new ConflictException("任务状态已变化，请重新核对");
@Controller("tasks/batch")
export class BatchController {
  private restoring = new Set<string>();
  private snapshots = new Map<string, { expires: number; before: Row[]; after: Row[] }>();
  constructor(private readonly db: PrismaService) {}
  @Post()
  async apply(@Body(new ZodPipe(change)) input: z.infer<typeof change>) {
    const ids = [...new Set(input.ids)];
    const result = await this.db.$transaction(async (tx) => {
      const parents = input.done === false ? await completedAncestors(tx, ids) : [];
      const where = { id: { in: [...ids, ...parents.map((p) => p.id)] } };
      const before = await tx.task.findMany({ where, select: fields });
      if (ids.some((id) => !before.some((t) => t.id === id))) throw conflict();
      if (input.done) await assertCanComplete(tx, ids);
      if (input.priority || input.stage)
        await tx.task.updateMany({
          where: { id: { in: ids } },
          data: { stage: input.stage, priority: input.priority },
        });
      if (input.done !== undefined)
        await tx.task.updateMany({
          where: { ...where, doneAt: input.done ? null : { not: null } },
          data: { doneAt: input.done ? new Date() : null },
        });
      return { before, after: await tx.task.findMany({ where, select: fields }) };
    });
    const token = randomUUID();
    for (const [key, item] of this.snapshots)
      if (item.expires < Date.now() || this.snapshots.size >= 64) this.snapshots.delete(key);
    this.snapshots.set(token, { ...result, expires: Date.now() + 60000 });
    return { updated: ids.length, token };
  }
  @Post(":token/undo")
  async undo(@Param("token") token: string) {
    const snap = this.snapshots.get(token);
    if (!snap || snap.expires < Date.now() || this.restoring.has(token)) throw conflict();
    this.restoring.add(token);
    try {
      const result = await this.db.$transaction(async (tx) => {
        if (this.snapshots.get(token) !== snap || snap.expires < Date.now()) throw conflict();
        const ids = snap.before.map((t) => t.id);
        const now = await tx.task.findMany({ where: { id: { in: ids } }, select: fields });
        if (
          snap.after.some(
            (a) =>
              !now.some(
                (t) =>
                  t.id === a.id &&
                  t.updatedAt.getTime() === a.updatedAt.getTime() &&
                  t.stage === a.stage &&
                  t.priority === a.priority &&
                  t.doneAt?.getTime() === a.doneAt?.getTime(),
              ),
          )
        )
          throw conflict();
        const reopen = snap.before
          .filter((t) => !t.doneAt && now.find((n) => n.id === t.id)?.doneAt)
          .map((t) => t.id);
        if ((await completedAncestors(tx, reopen)).some((t) => !reopen.includes(t.id))) throw conflict();
        for (const { id, priority, stage, doneAt } of snap.before)
          await tx.task.update({ where: { id }, data: { priority, stage, doneAt } });
        await assertCanComplete(
          tx,
          snap.before.filter((t) => t.doneAt && !now.find((n) => n.id === t.id)?.doneAt).map((t) => t.id),
        );
        return { restored: ids.length };
      });
      this.snapshots.delete(token);
      return result;
    } finally {
      this.restoring.delete(token);
    }
  }
}

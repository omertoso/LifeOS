import { BadRequestException, NotFoundException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";

export const MAX_TASK_DEPTH = 6;

export async function taskRemovalOptions(tx: Prisma.TransactionClient, id: number) {
  const task = await tx.task.findUnique({ where: { id } });
  if (!task) throw new NotFoundException("任务不存在");
  const scope = await tx.task.findMany({
    where: { projectId: task.projectId, milestoneId: task.milestoneId },
    select: { id: true, parentId: true, title: true, updatedAt: true },
    orderBy: { id: "asc" },
  });
  const byId = new Map(scope.map(item => [item.id, item]));
  const children = scope.filter(item => item.parentId === id);
  const depth = (child: number, root?: number) => {
    let parent = byId.get(child)?.parentId;
    let count = 1;
    const seen = new Set([child]);
    while (parent != null && !seen.has(parent)) {
      if (parent === root) return count;
      seen.add(parent);
      count++;
      parent = byId.get(parent)?.parentId;
    }
    return root === undefined ? count : 0;
  };
  const subtreeDepth = scope.reduce((max, item) => Math.max(max, depth(item.id, id)), 0);
  const options = children.length ? scope.filter(item => item.id !== id && !depth(item.id, id) &&
    depth(item.id) + subtreeDepth <= MAX_TASK_DEPTH) : [];
  const expected = createHash("sha256").update(JSON.stringify([task.updatedAt, children])).digest("hex");
  return {
    title: task.title, expected, children, options,
    defaultParent: options.some(item => item.id === task.parentId) ? task.parentId : null,
  };
}

export function chosenParent(raw: string | undefined) {
  if (raw === undefined || raw === "root") return null;
  if (!/^[1-9]\d{0,9}$/.test(raw)) throw new BadRequestException("上级任务无效");
  return Number(raw);
}

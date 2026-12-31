import { BadRequestException } from "@nestjs/common";
import { MAX_TASK_DEPTH } from "./removal-options";

type Placement = { id: number; parentId: number | null; projectId: number | null };

// Check the final tree, including children added while a project was in the bin.
export function assertTaskTree(tasks: Placement[]) {
  const byId = new Map(tasks.map(t => [t.id, t]));
  for (const task of tasks) {
    let cursor = task;
    for (let depth = 1; cursor.parentId !== null; depth++) {
      if (depth >= MAX_TASK_DEPTH) throw new BadRequestException(`任务层级最多 ${MAX_TASK_DEPTH} 层`);
      const parent = byId.get(cursor.parentId);
      if (!parent || parent.projectId !== cursor.projectId)
        throw new BadRequestException("父子任务必须属于同一项目");
      cursor = parent;
    }
  }
}

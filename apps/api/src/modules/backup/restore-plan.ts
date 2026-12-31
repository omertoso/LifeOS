import { assertTaskTree } from "../tasks/restore-validation";
import { assertDependencies } from "../tasks/dependencies";
import { BadRequestException, ConflictException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";

// Parent tables precede their dependents. Field names refer to the public JSON format.
export const delegates = {
  projects: "project",
  milestones: "milestone",
  cycles: "cycle",
  taskRecurrences: "taskRecurrence",
  tasks: "task",
  taskDependencies: "taskDependency",
  calendarEvents: "calendarEvent",
  habits: "habit",
  habitChecks: "habitCheck",
  ledgerEntries: "ledgerEntry",
  diaryEntries: "diaryEntry",
  goals: "goal",
  goalProgress: "goalProgress",
  notes: "note",
  renewals: "renewal",
  leads: "lead",
  monitorItems: "monitorItem",
  monitorSamples: "monitorSample",
  reflections: "reflection",
  healthLogs: "healthLog",
  healthSources: "healthSource",
  contacts: "contact",
  contactInteractions: "contactInteraction",
  entityLinks: "entityLink",
  readingPlans: "readingPlan",
  readingArticles: "readingArticle",
  readingHighlights: "readingHighlight",
  readingWords: "readingWord",
  readingReceipts: "readingReceipt",
  readingWordContexts: "readingWordContext",
} as const satisfies Record<string, keyof Prisma.TransactionClient>;
export type Table = keyof typeof delegates;
export const tables = Object.keys(delegates) as Table[];
type Row = Record<string, unknown>;
export type Dump = Record<Table, Row[]>;
// Use the registry order even if the request schema reorders JSON properties.
export const checksum = (data: Dump) =>
  createHash("sha256")
    .update(JSON.stringify(tables.map((k) => [k, data[k]])))
    .digest("hex");
const rssTables = ["readingReceipts","readingWordContexts"] as const;
export function legacyReadingChecksum(data:Partial<Dump>){
  if(rssTables.some(key=>data[key]!==undefined))return undefined;
  const legacyTables=tables.filter(key=>key!=="readingReceipts"&&key!=="readingWordContexts");
  if(!legacyTables.every(key=>Array.isArray(data[key])))return undefined;
  return createHash("sha256").update(JSON.stringify(legacyTables.map(key=>[key,data[key]]))).digest("hex");
}
export async function snapshot(tx: Prisma.TransactionClient) {
  const data = {} as Dump;
  for (const key of tables) {
    const model = tx[delegates[key]] as { findMany(): Promise<Row[]> };
    data[key] = await model.findMany();
  }
  return {
    schemaVersion: 5,
    exportedAt: new Date().toISOString(),
    app: "LifeOS",
    tables,
    checksum: checksum(data),
    data,
  };
}

const refs: Record<string, Table> = {
  projectId: "projects",
  parentId: "tasks",
  cycleId: "cycles",
  milestoneId: "milestones",
  predecessorId: "milestones",
  beforeId: "tasks",
  afterId: "tasks",
  goalId: "goals",
  contactId: "contacts",
  itemId: "monitorItems",
  habitId: "habits",
  planId: "readingPlans",
  articleId: "readingArticles",
  wordId: "readingWords",
};
const entities = new Map<string, Table>([
  ["project", "projects"],
  ["task", "tasks"],
  ["goal", "goals"],
  ["note", "notes"],
  ["contact", "contacts"],
]);
function id(n: unknown) {
  if (typeof n !== "number" || !Number.isInteger(n) || n <= 0 || n > 2147483647)
    throw new BadRequestException("备份记录编号无效");
  return n;
}
function ordered(rows: Row[], field: string) {
  const byId = new Map(rows.map((r) => [id(r.id), r]));
  const done = new Set<Row>(),
    result: Row[] = [];
  for (const start of rows) {
    const stack = new Set<Row>();
    let r: Row | undefined = start;
    while (r && !done.has(r)) {
      if (stack.has(r)) throw new BadRequestException("备份中的层级存在循环");
      stack.add(r);
      r = byId.get(r[field] as number);
    }
    for (const row of [...stack].reverse()) {
      done.add(row);
      result.push(row);
    }
  }
  return result;
}
const signature = (r: Row) =>
  JSON.stringify(
    Object.keys(r)
      .filter((k) => k !== "id")
      .sort()
      .map((k) => [k, r[k]]),
  );
const count = (data: Dump) => tables.reduce((n, k) => n + data[k].length, 0);
export function planRestore(current: Dump, data: Dump, mode: "replace" | "merge") {
  const replace = mode === "replace";
  const rows = {} as Dump;
  const ids = new Map<Table, Map<number, number>>();
  const changes: { table: Table; from: number; to: number; label: string }[] = [];
  let detached = 0;
  const known = new Map<Table, Map<number, Row>>();
  for (const key of tables) {
    const model = Prisma.dmmf.datamodel.models.find((m) => m.name.toLowerCase() === delegates[key].toLowerCase())!;
    const scalar = new Map(model.fields.filter((f) => f.kind !== "object").map((f) => [f.name, f]));
    const local = replace ? [] : current[key];
    const input: Row[] = key === "taskRecurrences" ? data[key].map(row => ({ catchUp: "all", ...row }))
      : key === "goals" ? data[key].map(row => ({ baseline: null, precision: 0, ...row })) : data[key];
    const output = (rows[key] = [] as Row[]);
    const dest = new Map<number, Row>();
    known.set(key, dest);
    const mapping = new Map<number, number>();
    ids.set(key, mapping);
    const incoming = new Set<number>();
    let max = 0;
    for (const r of input) {
      if (Object.keys(r).some((k) => !scalar.has(k)))
        throw new BadRequestException(key + " 含未知字段，请检查备份版本");
      if (key === "taskRecurrences" && !["all", "latest", "skip"].includes(String(r.catchUp)))
        throw new BadRequestException("备份含无效的重复任务补偿方式");
      if (key === "taskDependencies") continue;
      const n = id(r.id);
      if (incoming.has(n)) throw new BadRequestException(key + " 存在重复编号");
      incoming.add(n);
      max = Math.max(max, n);
    }
    const matches = new Map<string, number[]>();
    for (const r of local) {
      if (key === "taskDependencies") continue;
      const n = id(r.id);
      max = Math.max(max, n);
      dest.set(n, r);
      const sig = signature(r);
      const pool = matches.get(sig) ?? [];
      pool.push(n);
      matches.set(sig, pool);
    }
    const edges = new Set(key === "taskDependencies" ? local.map((r) => [r.beforeId, r.afterId].join("/")) : []);
    const source =
      key === "tasks"
        ? ordered(input, "parentId")
        : key === "milestones"
          ? ordered(input, "predecessorId")
          : input;
    const claimed = new Set<number>();
    for (const original of source) {
      const defaults:Row = key==="notes" ? {focusStarted:null,focusPayload:null}
        : key==="renewals" ? {calendarPeriod:null,anchorDay:null,completedAt:null}
        : key==="readingPlans" ? {mode:"daily",readerMode:"study",lastSuccess:null}
        : key==="readingHighlights" ? {startOffset:-1,endOffset:-1} : {};
      const row:Row = {...defaults,...original};
      for (const [field, value] of Object.entries(row)) {
        if (value == null) continue;
        const target =
          field === "sourceId" || field === "targetId"
            ? entities.get(String(row[field.slice(0, -2) + "Type"]))
            : refs[field];
        if (!target) {
          if (field === "sourceId" || field === "targetId") throw new BadRequestException("未知关联类型");
          continue;
        }
        const ref = id(value);
        const mapped = ids.get(target)?.get(ref);
        if (mapped !== undefined) {
          row[field] = mapped;
          continue;
        }
        // Old exports can contain articles whose subscription had already been removed.
        // On full replacement the original ID is safe to preserve because the target table is empty.
        if (replace && key === "readingArticles" && field === "planId") continue;
        // Partial legacy imports may omit an optional parent. Never bind to a same-number local record.
        if (!replace && !scalar.get(field)?.isRequired && !known.get(target)?.has(ref)) {
          row[field] = null;
          detached++;
          continue;
        }
        throw new BadRequestException(key + " 缺少备份内的 " + target + " #" + ref + "，已取消恢复");
      }
      if (key === "taskDependencies") {
        const before = known.get("tasks")!.get(id(row.beforeId)),
          after = known.get("tasks")!.get(id(row.afterId));
        if (!before || !after || before === after || (before.projectId ?? null) !== (after.projectId ?? null))
          throw new BadRequestException("任务依赖跨项目或无效");
        const edge = [row.beforeId, row.afterId].join("/");
        if (edges.has(edge)) {
          if (replace) throw new BadRequestException("重复任务依赖");
          continue;
        }
        edges.add(edge);
        output.push(row);
        continue;
      }
      for (const field of ["milestoneId", "cycleId", "predecessorId", "parentId"]) {
        if (
          row[field] != null &&
          known.get(refs[field]!)?.get(id(row[field]))?.projectId !== (row.projectId ?? null)
        )
          throw new BadRequestException(key + " 的关联不属于同一项目");
      }
      const from = id(row.id);
      let to = from;
      if (dest.has(from)) {
        const sig = signature(row);
        const existing =
          signature(dest.get(from)!) === sig
            ? from
            : matches.get(sig)?.find((n) => !incoming.has(n) && !claimed.has(n));
        if (existing !== undefined) {
          mapping.set(from, existing);
          claimed.add(existing);
          continue;
        }
        to = id(++max);
        row.id = to;
        changes.push({
          table: key,
          from,
          to,
          label: String(row.name ?? row.title ?? row.label ?? "").slice(0, 80),
        });
      }
      mapping.set(from, to);
      dest.set(to, row);
      output.push(row);
    }
  }
  // Validate after ID remapping, on the exact union that would be committed.
  const finalRows = (key: Table) => replace ? rows[key] : [...current[key], ...rows[key]];
  assertTaskTree(finalRows("tasks").map(t => ({
    id: id(t.id), parentId: t.parentId == null ? null : id(t.parentId),
    projectId: t.projectId == null ? null : id(t.projectId),
  })));
  const dependencies = finalRows("taskDependencies").map(r => ({
    beforeId: id(r.beforeId), afterId: id(r.afterId),
  }));
  for (const link of finalRows("entityLinks")) {
    if (link.sourceType === "task" && link.targetType === "task" && link.relation === "blocks")
      dependencies.push({ beforeId: id(link.sourceId), afterId: id(link.targetId) });
  }
  assertDependencies([], dependencies);
  const inserted = count(rows);
  const preview = {
    mode,
    inserted,
    unchanged: count(data) - inserted,
    current: count(current),
    detached,
    remapped: changes.length,
    changes: changes.slice(0, 30),
    token: createHash("sha256")
      .update(JSON.stringify([mode, current, data]))
      .digest("hex"),
  };
  return { rows, preview };
}

export async function applyPlan(tx: Prisma.TransactionClient, rows: Dump, replace: boolean) {
  if (replace)
    for (const key of [...tables].reverse())
      await (tx[delegates[key]] as { deleteMany(): Promise<unknown> }).deleteMany();
  for (const key of tables) {
    if (!rows[key].length) continue;
    const model = tx[delegates[key]] as unknown as {
      createMany(args: { data: Row[] }): Promise<{ count: number }>;
    };
    try {
      const result = await model.createMany({ data: rows[key] });
      if (result.count !== rows[key].length) throw new BadRequestException(key + " 记录数不符");
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
        throw new ConflictException(key + " 存在唯一字段冲突，已回滚，请核对两份数据");
      throw new BadRequestException(key + " 记录格式或关联无效，已回滚");
    }
  }
}

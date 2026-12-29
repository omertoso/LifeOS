import { ConflictException, NotFoundException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { z } from "zod";
type Tx = Prisma.TransactionClient;
const local = { id: z.number().int().positive(), version: z.string().length(64) };
const line = z
  .string()
  .trim()
  .min(1)
  .max(400)
  .regex(/^[^\r\n\u0000]+$/);
export const citation = z.object({
  source: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("rss"), ...local }),
    z.object({ kind: z.literal("note"), ...local }),
    z.object({
      kind: z.literal("obsidian"),
      vault: line,
      file: line.refine(
        (s) => !s.startsWith("/") && !s.split(/[\\/]/).includes("..") && !s.includes("://"),
        "请填写库内相对路径",
      ),
    }),
  ]),
  context: z.string().trim().max(500),
});
const hash = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const prefix = (question: number) => "learning-ref/" + question + "/";
async function scope(tx: Tx, question: number) {
  const row = await tx.note.findUnique({ where: { id: question }, select: { reportKey: true } });
  if (!row?.reportKey?.startsWith("learning/")) throw new NotFoundException("学习问题不存在");
  const project = await tx.entityLink.findFirst({
    where: { sourceId: question, sourceType: "note", targetType: "project", relation: "learning_project" },
  });
  if (!project) return [];
  const links = await tx.entityLink.findMany({
    where: {
      OR: [
        { sourceType: "note", targetType: "project", targetId: project.targetId },
        { sourceType: "project", sourceId: project.targetId, targetType: "note" },
      ],
    },
  });
  return links.map((e) => (e.sourceType === "note" ? e.sourceId : e.targetId)).filter((id) => id !== question);
}
const article = { id: true, title: true, source: true, url: true, sourceKey: true } as const;
const note = { id: true, title: true, updatedAt: true } as const;
export async function sources(tx: Tx, question: number, q: string) {
  const ids = await scope(tx, question);
  const rows = await tx.note.findMany({
    where: { reportKey: { startsWith: prefix(question) } },
    orderBy: { id: "desc" },
    select: { id: true, title: true, body: true, reportKey: true },
  });
  const notes = await tx.note.findMany({
    where: { id: { in: ids }, title: { contains: q } },
    orderBy: { updatedAt: "desc" },
    take: 30,
    select: note,
  });
  const rss = await tx.readingArticle.findMany({
    where: { OR: [{ title: { contains: q } }, { source: { contains: q } }] },
    orderBy: { id: "desc" },
    take: 30,
    select: article,
  });
  const saved = rows.map((r) => {
    const [, , kind, key] = r.reportKey!.split("/");
    return { id: r.id, title: r.title, body: r.body, kind, target: Number(key) || null };
  });
  return {
    saved,
    choices: [
      ...notes.map((n) => ({ kind: "note", id: n.id, title: n.title, version: hash(n) })),
      ...rss.map((a) => ({ kind: "rss", id: a.id, title: a.title + " · " + a.source, version: hash(a) })),
    ],
  };
}
export async function cite(tx: Tx, question: number, input: z.infer<typeof citation>) {
  const { source, context } = input;
  const key = source.kind === "obsidian" ? 0 : source.id;
  const reportKey = prefix(question) + source.kind + "/" + key + "/" + hash(input);
  const prior = await tx.note.findUnique({ where: { reportKey }, select: { id: true } });
  if (prior) return prior;
  const ids = await scope(tx, question);
  const stale = () => new ConflictException("来源已变动，请重新选择并核对");
  let label: string, locator: string;
  if (source.kind === "obsidian") {
    label = "Obsidian · " + source.vault + " / " + source.file;
    locator =
      "obsidian://open?vault=" + encodeURIComponent(source.vault) + "&file=" + encodeURIComponent(source.file);
  } else if (source.kind === "note") {
    const n = await tx.note.findUnique({ where: { id: key }, select: note });
    if (!n || !ids.includes(key) || hash(n) !== source.version) throw stale();
    label = "项目资料 · " + n.title;
    locator = "笔记 #" + key + " · " + n.updatedAt.toISOString();
  } else {
    const a = await tx.readingArticle.findUnique({ where: { id: key }, select: article });
    if (!a || hash(a) !== source.version) throw stale();
    label = "RSS · " + a.title;
    locator = ["文章 #" + key, a.source, a.url].filter(Boolean).join(" · ");
  }
  const saved = await tx.note.create({
    data: {
      title: label.slice(0, 120),
      body: [locator, label, context].filter(Boolean).join("\n\n"),
      reportKey,
      tags: "学习引用",
      inbox: false,
    },
    select: { id: true },
  });
  await tx.entityLink.create({
    data: {
      sourceType: "note",
      sourceId: question,
      targetType: "note",
      targetId: saved.id,
      relation: "learning_reference",
    },
  });
  return saved;
}

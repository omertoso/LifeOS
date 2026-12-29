import type { Note, ProjectDetail } from "./types";
import { api } from "./api";
type Doc = Pick<Note, "id" | "title" | "body" | "tags" | "updatedAt">;

// Stable IDs disambiguate duplicate titles and keep paths within the archive.
function fileStem(title: string, id: number) {
  const safe = title
    .normalize("NFC")
    .replace(/[\\/:*?"<>|#^[\]\x00-\x1f\x7f]/g, "-")
    .replace(/^\.+/, "")
    .trim();
  return (Array.from(safe).slice(0, 48).join("") || "笔记") + "-" + id;
}
function markdown(n: Doc) {
  // Existing frontmatter is owned by the author. Never prepend a second block.
  if (/^\uFEFF?---\r?\n[\s\S]*?^---[ \t]*\r?$/m.test(n.body) && /^\uFEFF?---\r?\n/.test(n.body)) return n.body;
  const fields = {
    title: n.title,
    lifeos_id: n.id,
    updated: n.updatedAt,
    tags:
      n.tags
        ?.split(/[,，]/)
        .map((t) => t.trim())
        .filter(Boolean) ?? [],
  };
  return [
    "---",
    ...Object.entries(fields).map(([key, val]) => key + ": " + JSON.stringify(val)),
    "---",
    "",
    n.body,
  ].join("\n");
}
export function download(name: string, file: Blob) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export function exportNote(n: Doc) {
  download(fileStem(n.title, n.id) + ".md", new Blob([markdown(n)], { type: "text/markdown;charset=utf-8" }));
}
export function downloadMarkdown(title: string, body: string) {
  download(title + ".md", new Blob([body], { type: "text/markdown;charset=utf-8" }));
}
export async function exportProject(id: number) {
  const [{ zip, strToU8 }, { project, tasks, milestones }, { docs }] = await Promise.all([
    import("fflate"),
    api.get<ProjectDetail>("/projects/" + id),
    api.get<{ docs: Doc[] }>("/workbench/wiki/" + id + "?includeBody=1"),
  ]);
  const files: Record<string, Uint8Array> = {};
  const home = fileStem(project.name, id);
  const lines = [
    "# " + project.name,
    "",
    project.note || "",
    "",
    "完成 " + project.taskDone + " / " + project.taskTotal,
    project.nextAction ? "下一步 · " + project.nextAction : "",
    project.dueDay ? "截止 · " + project.dueDay : "",
    "",
    "## 里程碑",
    "",
    ...milestones.map((m) => "- [" + (m.doneAt ? "x" : " ") + "] " + m.title + (m.dueDay ? " · " + m.dueDay : "")),
    "",
    "## 任务",
    "",
  ];
  const children = new Map<number, typeof tasks>();
  for (const task of tasks) {
    const key = task.parentId ?? 0;
    const group = children.get(key) ?? [];
    group.push(task);
    children.set(key, group);
  }
  const seen = new Set<number>();
  function write(t: (typeof tasks)[number], level: number) {
    if (seen.has(t.id)) return;
    seen.add(t.id);
    const indent = "  ".repeat(level);
    lines.push(indent + "- [" + (t.doneAt ? "x" : " ") + "] " + t.title + (t.dueDay ? " · " + t.dueDay : ""));
    if (t.notes) lines.push(...t.notes.split("\n").map((line) => indent + "  " + line));
    for (const child of children.get(t.id) ?? []) write(child, level + 1);
  }
  for (const t of children.get(0) ?? []) write(t, 0);
  for (const t of tasks) write(t, 0);
  lines.push("", "## 项目资料", "");
  for (const n of docs) {
    if (typeof n.body !== "string") throw Error("预览服务版本过旧，请重启 LifeOS 服务");
    const name = fileStem(n.title, n.id) + ".md";
    files[home + "/资料/" + name] = strToU8(markdown(n));
    lines.push("- [" + n.title.replace(/[\\[\]]/g, "\\$&") + "](<资料/" + name + ">)");
  }
  files[home + "/项目概览.md"] = strToU8(lines.join("\n"));
  const blob = await new Promise<Blob>((resolve, reject) =>
    zip(files, { level: 4 }, (err, data) => {
      if (err) reject(err);
      else resolve(new Blob([new Uint8Array(data)], { type: "application/zip" }));
    }),
  );
  download(home + ".zip", blob);
}

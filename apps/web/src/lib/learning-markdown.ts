import { api } from "./api";
import { exportNote } from "./markdown";

type RecordBody = { id: number; createdAt: string; body: string };
type Archive = {
  question: RecordBody & { title: string; origin: number | null };
  exportedAt: string;
  resolved: boolean;
  goal: { id: number; title: string } | null;
  missing: string[];
  plans: {
    id: number;
    title: string;
    project: { id: number; name: string } | null;
    dueDay: string | null;
    doneAt: string | null;
  }[];
  sources: (RecordBody & { kind: string; target: number | null; available: boolean | null })[];
  rows: (RecordBody & { kind: string })[];
};

// Preserve arbitrary Markdown and untrusted feed text without rendering embedded links or HTML.
function literal(text: string) {
  let size = 3;
  for (const run of text.match(/`+/g) ?? []) size = Math.max(size, run.length + 1);
  const fence = "`".repeat(size);
  return [fence + "text", text, fence].join("\n");
}
const stamp = (value: string) => new Date(value).toLocaleString("zh-CN", { hour12: false });
export function learningMarkdown(archive: Archive, origin: string) {
  const { question, goal, plans, rows, sources, missing } = archive;
  const link = (label: string, path: string) => "[" + label + "](" + origin + path + ")";
  const note = (n: RecordBody) => link("笔记 #" + n.id, "/notes?note=" + n.id) + " · " + stamp(n.createdAt);
  const lines: string[] = [];
  const add = (...parts: string[]) => lines.push(...parts);
  add("# 学习问题 · " + (archive.resolved ? "已解决" : "待解决"), note(question), literal(question.body));
  if (question.origin) add(link("原任务 #" + question.origin, "/tasks?focusTask=" + question.origin));
  if (goal) add(link("当前关联 KR #" + goal.id, "/goals?focus=" + goal.id), literal(goal.title));
  if (missing.length) add("## 未找到的关联记录", missing.map((s) => "- " + s).join("\n"));
  add("## 参考资料");
  if (!sources.length) add("暂无引用");
  for (const s of sources) {
    const label = s.kind === "rss" ? "RSS" : s.kind === "note" ? "项目资料" : "Obsidian";
    add("### " + label + " · " + note(s), literal(s.body));
    if (s.available && s.target)
      add(link("查看本地来源 #" + s.target, (s.kind === "rss" ? "/reading?article=" : "/notes?note=") + s.target));
    else if (s.available === false) add("原始来源不可用，已保留引用时的记录。");
    else add("仅保留 Obsidian 定位信息，未读取文件。");
  }
  add("## 实践与反馈");
  if (!rows.length) add("暂无实践记录");
  let n = 0;
  for (const r of rows) {
    const title =
      r.kind === "attempt"
        ? "第 " + ++n + " 次尝试"
        : r.kind === "feedback"
          ? "反馈"
          : r.kind === "resolution"
            ? "解决办法"
            : "记录";
    add("### " + title + " · " + note(r), literal(r.body));
  }
  add("## 实践安排 · 导出时状态");
  if (!plans.length) add("暂无安排");
  for (const t of plans) {
    add(
      link("任务 #" + t.id, "/tasks?focusTask=" + t.id) +
        " · " +
        (t.dueDay ?? "未排期") +
        " · " +
        (t.doneAt ? "完成于 " + stamp(t.doneAt) : "待办"),
      literal(t.title + "\n" + (t.project ? "项目 #" + t.project.id + " · " + t.project.name : "独立任务")),
    );
  }
  add("---", "导出于 " + stamp(archive.exportedAt) + " · 仅含已保存记录。LifeOS 链接需在原服务可用时打开。");
  return lines.join("\n\n") + "\n";
}
export async function exportLearning(id: number) {
  const archive = await api.get<Archive>("/tasks/learning/" + id + "/export");
  if (archive.question?.id !== id) throw new Error("未取得对应的学习问题");
  exportNote({
    id,
    title: "学习历程-" + archive.question.title,
    body: learningMarkdown(archive, window.location.origin),
    tags: "学习历程",
    updatedAt: archive.exportedAt,
  });
  return archive.missing.length + archive.sources.filter((s) => s.available === false).length;
}

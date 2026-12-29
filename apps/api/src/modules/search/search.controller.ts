import { Controller, Get, Query } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";

/** 单条命中：统一的跳转信息，前端按 route 导航 */
export interface SearchHit {
  type: string; // 分组键
  label: string; // 分组名
  id: number;
  title: string;
  subtitle: string | null;
  route: string; // 跳转路由
}

const PER_GROUP = 6;

/** 截断长文本，避免把整篇笔记塞进搜索结果 */
function clip(text: string | null | undefined, max = 60): string | null {
  if (!text) return null;
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/**
 * 全局搜索：一次请求按业务类型检索。
 * SQLite 的 contains 即 LIKE，中文按字面匹配足够；单用户本地数据量小，不需要 FTS。
 */
@Controller("search")
export class SearchController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  async search(@Query("q") q?: string, @Query("scope") scope?: string) {
    const kw = (q ?? "").trim();
    if (kw.length < 1) return { q: kw, total: 0, groups: [] };

    const [tasks, notes, diary, ledger, contacts, projects, milestones, goals, habits, renewals, leads, highlights] = await Promise.all([
      this.db.task.findMany({
        where: { OR: [{ title: { contains: kw } }, { notes: { contains: kw } }, { tag: { contains: kw } }] },
        orderBy: { createdAt: "desc" },
        take: PER_GROUP,
      }),
      this.db.note.findMany({
        where: { OR: [{ title: { contains: kw } }, { body: { contains: kw } }, { tags: { contains: kw } }] },
        orderBy: { updatedAt: "desc" },
        take: PER_GROUP,
      }),
      this.db.diaryEntry.findMany({
        where: { OR: [{ heading: { contains: kw } }, { body: { contains: kw } }] },
        orderBy: [{ day: "desc" }, { id: "desc" }],
        take: PER_GROUP,
      }),
      this.db.ledgerEntry.findMany({
        where: { OR: [{ category: { contains: kw } }, { memo: { contains: kw } }] },
        orderBy: [{ spentOn: "desc" }, { id: "desc" }],
        take: PER_GROUP,
      }),
      scope === "workbench" ? [] : this.db.contact.findMany({
        where: {
          OR: [
            { name: { contains: kw } },
            { relation: { contains: kw } },
            { phone: { contains: kw } },
            { email: { contains: kw } },
            { wechat: { contains: kw } },
            { note: { contains: kw } },
          ],
        },
        orderBy: { name: "asc" },
        take: PER_GROUP,
      }),
      this.db.project.findMany({
        where: { OR: [{ name: { contains: kw } }, { nextAction: { contains: kw } }, { note: { contains: kw } }] },
        orderBy: { createdAt: "desc" },
        take: PER_GROUP,
      }),
      this.db.milestone.findMany({
        where: { OR: [{ title: { contains: kw } }, { note: { contains: kw } }] },
        orderBy: { id: "desc" },
        take: PER_GROUP,
        include: { project: { select: { name: true } } },
      }),
      this.db.goal.findMany({
        where: { OR: [{ title: { contains: kw } }, { why: { contains: kw } }] },
        orderBy: { id: "desc" },
        take: PER_GROUP,
      }),
      this.db.habit.findMany({
        where: { name: { contains: kw }, archived: false },
        orderBy: { id: "desc" },
        take: PER_GROUP,
      }),
      this.db.renewal.findMany({
        where: { OR: [{ name: { contains: kw } }, { note: { contains: kw } }] },
        orderBy: { dueDay: "asc" },
        take: PER_GROUP,
      }),
      scope === "workbench" ? [] : this.db.lead.findMany({
        where: { OR: [{ name: { contains: kw } }, { source: { contains: kw } }, { nextAction: { contains: kw } }, { note: { contains: kw } }] },
        orderBy: { createdAt: "desc" },
        take: PER_GROUP,
      }),
      this.db.readingHighlight.findMany({
        where: { note: { contains: kw } },
        orderBy: { id: "desc" },
        take: PER_GROUP,
        select: { id: true, articleId: true, paragraph: true, note: true, article: { select: { title: true } } },
      }),
    ]);

    const groups: { type: string; label: string; items: SearchHit[] }[] = [];
    const push = (type: string, label: string, items: SearchHit[]) => {
      if (items.length) groups.push({ type, label, items });
    };

    push(
      "tasks",
      "任务",
      tasks.map((t) => ({
        type: "tasks",
        label: "任务",
        id: t.id,
        title: t.title,
        subtitle: [t.tag, t.dueDay ? `截止 ${t.dueDay}` : null, t.doneAt ? "已完成" : null]
          .filter(Boolean)
          .join(" · ") || null,
        route: "/tasks",
      })),
    );
    push(
      "notes",
      "知识库",
      notes.map((n) => ({
        type: "notes",
        label: "知识库",
        id: n.id,
        title: n.title,
        subtitle: [n.tags ? `#${n.tags.split(",").join(" #")}` : null, clip(n.body)].filter(Boolean).join(" — ") || null,
        route: `/notes?note=${n.id}`,
      })),
    );
    push(
      "contacts",
      "联系人",
      contacts.map((c) => ({
        type: "contacts",
        label: "联系人",
        id: c.id,
        title: c.name,
        subtitle: [c.relation, c.phone, c.wechat].filter(Boolean).join(" · ") || null,
        route: "/contacts",
      })),
    );
    push(
      "diary",
      "日记",
      diary.map((d) => ({
        type: "diary",
        label: "日记",
        id: d.id,
        title: d.heading ?? d.day,
        subtitle: `${d.day} — ${clip(d.body) ?? ""}`,
        route: "/diary",
      })),
    );
    push(
      "ledger",
      "记账",
      ledger.map((e) => ({
        type: "ledger",
        label: "记账",
        id: e.id,
        title: `${e.category} ${e.kind === "income" ? "+" : "-"}¥${(e.cents / 100).toFixed(2)}`,
        subtitle: [e.spentOn, clip(e.memo)].filter(Boolean).join(" · ") || null,
        route: "/ledger",
      })),
    );
    push(
      "projects",
      "项目",
      projects.map((p) => ({
        type: "projects",
        label: "项目",
        id: p.id,
        title: p.name,
        subtitle: p.nextAction ? `下一步：${p.nextAction}` : clip(p.note),
        route: `/projects/${p.id}`,
      })),
    );
    push(
      "milestones",
      "里程碑",
      milestones.map((m) => ({
        type: "milestones",
        label: "里程碑",
        id: m.id,
        title: m.title,
        subtitle: `属于「${m.project.name}」`,
        route: `/projects/${m.projectId}`,
      })),
    );
    push(
      "goals",
      "目标",
      goals.map((g) => ({
        type: "goals",
        label: "目标",
        id: g.id,
        title: g.title,
        subtitle: `${g.progressValue}/${g.targetValue}${g.unit ?? ""}${g.deadline ? ` · 截止 ${g.deadline}` : ""}`,
        route: "/goals",
      })),
    );
    push(
      "habits",
      "习惯",
      habits.map((h) => ({
        type: "habits",
        label: "习惯",
        id: h.id,
        title: `${h.emoji} ${h.name}`,
        subtitle: h.cadence === "weekly" ? `每周 ${h.weeklyGoal ?? 3} 次` : "每日",
        route: "/habits",
      })),
    );
    push(
      "renewals",
      "到期提醒",
      renewals.map((r) => ({
        type: "renewals",
        label: "到期提醒",
        id: r.id,
        title: r.name,
        subtitle: `到期 ${r.dueDay}`,
        route: "/renewals",
      })),
    );
    push(
      "leads",
      "线索",
      leads.map((l) => ({
        type: "leads",
        label: "线索",
        id: l.id,
        title: l.name,
        subtitle: [l.source, l.nextAction ? `下次：${l.nextAction}` : null].filter(Boolean).join(" · ") || null,
        route: "/leads",
      })),
    );

    push("reading", "阅读批注", highlights.map(h => ({
      type: "reading",
      label: "阅读批注",
      id: h.id,
      title: h.article.title,
      subtitle: `第 ${h.paragraph + 1} 段 · ${clip(h.note) ?? ""}`,
      route: `/reading?article=${h.articleId}&paragraph=${h.paragraph}`,
    })));

    return { q: kw, total: groups.reduce((s, g) => s + g.items.length, 0), groups };
  }
}

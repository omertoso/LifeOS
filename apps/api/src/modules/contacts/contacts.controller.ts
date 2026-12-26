import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { isRealDay } from "@lifeos/shared";
import { CONTACT_RELATIONS, INTERACTION_KINDS, dayDiff, daysToBirthday, localDay } from "@lifeos/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const realDay = z.string().regex(DAY_RE).refine(isRealDay, "日期不存在");

const CreateContact = z.object({
  name: z.string().trim().min(1, "姓名不能为空").max(60),
  relation: z.enum(CONTACT_RELATIONS).default("朋友"),
  phone: z.string().trim().max(40).nullish(),
  email: z.string().trim().max(120).nullish(),
  wechat: z.string().trim().max(60).nullish(),
  birthday: realDay.nullish(),
  contactFreqDays: z.number().int().min(1).max(3650).nullish(),
  lastContactDay: realDay.nullish(),
  note: z.string().trim().max(1000).nullish(),
  pinned: z.boolean().default(false),
});

const UpdateContact = CreateContact.partial();

const CreateInteraction = z.object({
  day: realDay.optional(),
  kind: z.enum(INTERACTION_KINDS).default("微信"),
  summary: z.string().trim().max(1000).nullish(),
});

const CreateFollowUp = z.object({
  title: z.string().trim().min(1, "任务标题不能为空").max(200),
  dueDay: realDay.nullish(),
});

/** 天数差与生日计算统一走 @lifeos/shared，避免各处逻辑漂移 */

@Controller("contacts")
export class ContactsController {
  constructor(private readonly db: PrismaService) {}

  /** 联系人列表：置顶优先 → 待联系/近期生日优先 → 姓名 */
  @Get()
  async list(@Query("relation") relation?: string, @Query("q") q?: string) {
    const today = localDay();
    const rows = await this.db.contact.findMany({
      where: {
        ...(relation ? { relation } : {}),
        ...(q ? { OR: [{ name: { contains: q } }, { note: { contains: q } }, { phone: { contains: q } }] } : {}),
      },
      include: {
        interactions: { orderBy: [{ day: "desc" }, { id: "desc" }], take: 1 },
        _count: { select: { interactions: true } },
      },
    });

    return rows
      .map((c) => {
        const lastDay = c.interactions[0]?.day ?? c.lastContactDay ?? null;
        const daysSinceContact = lastDay ? dayDiff(lastDay, today) : null;
        const daysToBirth = daysToBirthday(c.birthday, today);
        // 逾期联系：有期望频率且已超过（或从未联系过）
        const overdueContact =
          c.contactFreqDays != null && (daysSinceContact == null || daysSinceContact >= c.contactFreqDays);
        return {
          id: c.id,
          name: c.name,
          relation: c.relation,
          phone: c.phone,
          email: c.email,
          wechat: c.wechat,
          birthday: c.birthday,
          contactFreqDays: c.contactFreqDays,
          lastContactDay: lastDay,
          daysSinceContact,
          daysToBirthday: daysToBirth,
          overdueContact,
          note: c.note,
          pinned: c.pinned,
          interactionCount: c._count.interactions,
        };
      })
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        // 近期生日（14 天内）优先，其次待联系，再按姓名
        const aBirth = a.daysToBirthday != null && a.daysToBirthday <= 14 ? 0 : 1;
        const bBirth = b.daysToBirthday != null && b.daysToBirthday <= 14 ? 0 : 1;
        if (aBirth !== bBirth) return aBirth - bBirth;
        if (a.overdueContact !== b.overdueContact) return a.overdueContact ? -1 : 1;
        return a.name.localeCompare(b.name, "zh-CN");
      });
  }

  /** 待办提醒：14 天内生日 + 逾期未联系 */
  @Get("reminders")
  async reminders() {
    const today = localDay();
    const rows = await this.db.contact.findMany({
      include: { interactions: { orderBy: [{ day: "desc" }, { id: "desc" }], take: 1 } },
    });

    const birthdays: { id: number; name: string; relation: string; birthday: string; daysLeft: number }[] = [];
    const overdue: { id: number; name: string; relation: string; daysSinceContact: number | null; freqDays: number }[] = [];

    for (const c of rows) {
      const left = daysToBirthday(c.birthday, today);
      if (left != null && left <= 14) {
        birthdays.push({ id: c.id, name: c.name, relation: c.relation, birthday: c.birthday!, daysLeft: left });
      }
      const lastDay = c.interactions[0]?.day ?? c.lastContactDay ?? null;
      const since = lastDay ? dayDiff(lastDay, today) : null;
      if (c.contactFreqDays != null && (since == null || since >= c.contactFreqDays)) {
        overdue.push({
          id: c.id,
          name: c.name,
          relation: c.relation,
          daysSinceContact: since,
          freqDays: c.contactFreqDays,
        });
      }
    }

    birthdays.sort((a, b) => a.daysLeft - b.daysLeft);
    overdue.sort((a, b) => (b.daysSinceContact ?? 9999) - (a.daysSinceContact ?? 9999));
    return { birthdays, overdue };
  }

  /** 单人详情：档案 + 全部互动记录（倒序） */
  @Get(":id")
  async detail(@Param("id", ParseIntPipe) id: number) {
    const contact = await this.db.contact.findUniqueOrThrow({ where: { id } });
    const interactions = await this.db.contactInteraction.findMany({
      where: { contactId: id },
      orderBy: [{ day: "desc" }, { id: "desc" }],
      take: 200,
    });
    return { contact, interactions };
  }

  @Post()
  create(@Body(new ZodPipe(CreateContact)) dto: z.infer<typeof CreateContact>) {
    return this.db.contact.create({ data: dto });
  }

  @Patch(":id")
  async update(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(UpdateContact)) dto: z.infer<typeof UpdateContact>) {
    await this.db.contact.update({ where: { id }, data: dto });
    return this.db.contact.findUniqueOrThrow({ where: { id } });
  }

  @Delete(":id")
  async remove(@Param("id", ParseIntPipe) id: number) {
    await this.db.entityLink.deleteMany({ where: { OR: [{ sourceType: "contact", sourceId: id }, { targetType: "contact", targetId: id }] } });
    await this.db.contact.delete({ where: { id } }); // 互动记录级联删除
    return { ok: true };
  }

  /** 记一次互动，并把人档案里的最近联系日推到这次 */
  @Post(":id/interactions")
  async addInteraction(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(CreateInteraction)) dto: z.infer<typeof CreateInteraction>) {
    const day = dto.day ?? localDay();
    const created = await this.db.contactInteraction.create({
      data: { contactId: id, day, kind: dto.kind, summary: dto.summary ?? null },
    });
    await this.db.contact.update({ where: { id }, data: { lastContactDay: day } });
    return created;
  }

  /** 把联系人记录里的下一步变成任务，并自动建立联系人 ↔ 任务关联。 */
  @Post(":id/follow-up")
  async createFollowUp(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(CreateFollowUp)) dto: z.infer<typeof CreateFollowUp>) {
    await this.db.contact.findUniqueOrThrow({ where: { id } });
    return this.db.$transaction(async (tx) => {
      const task = await tx.task.create({ data: { title: dto.title, dueDay: dto.dueDay ?? null } });
      await tx.entityLink.create({
        data: { sourceType: "contact", sourceId: id, targetType: "task", targetId: task.id, relation: "related" },
      });
      return task;
    });
  }

  @Delete(":id/interactions/:iid")
  async removeInteraction(@Param("id", ParseIntPipe) id: number, @Param("iid", ParseIntPipe) iid: number) {
    await this.db.contactInteraction.deleteMany({ where: { id: iid, contactId: id } });
    // 删掉最新一条后，把最近联系日回退到剩下的最新一条
    const latest = await this.db.contactInteraction.findFirst({
      where: { contactId: id },
      orderBy: [{ day: "desc" }, { id: "desc" }],
    });
    await this.db.contact.update({ where: { id }, data: { lastContactDay: latest?.day ?? null } });
    return { ok: true, lastContactDay: latest?.day ?? null };
  }
}

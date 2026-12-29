import {recycle} from "../backup/recycle";
import { ConflictException, BadRequestException, Body, Controller, Delete, Get, Header, NotFoundException, Param, ParseIntPipe, Patch, Post, Query } from "@nestjs/common";
import { translateDay, calendarRange, timeFields, validateSlot } from "../../common/calendar";
import { isRealDay, localDay } from "@lifeos/shared";
import { z } from "zod";
import { ZodPipe } from "../../common/zod.pipe";
import { PrismaService } from "../../prisma/prisma.service";
import { calendarFeed, subscriptionWindow } from "./calendar-feed";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isRealDay, "日期不存在");
const Fields = {
  ...timeFields,
  title: z.string().trim().min(1, "事项名称不能为空").max(200),
  kind: z.enum(["meeting", "appointment", "trip", "other"]).default("other"),
  startDay: Day,
  endDay: Day.nullish(),
  note: z.string().trim().max(2000).nullish(),
  projectId: z.number().int().positive().nullish(),
};
const CreateEvent = z.object(Fields).refine((event) => !event.endDay || event.endDay >= event.startDay, "结束日期不能早于开始日期");
const UpdateEvent = z.object({
  moveRange:z.boolean().optional(),
  expectedUpdatedAt:z.string().datetime().optional(),
  ...timeFields,
  title: Fields.title.optional(),
  kind: Fields.kind.optional(),
  startDay: Day.optional(),
  endDay: Day.nullish(),
  note: z.string().trim().max(2000).nullish(),
  projectId: z.number().int().positive().nullish(),
});

@Controller("calendar-events")
export class CalendarEventsController {
  constructor(private readonly db: PrismaService) {}

  @Get("subscription.ics")
  @Header("Content-Type", "text/calendar; charset=utf-8")
  @Header("Cache-Control", "private, no-store")
  async subscription() {
    const { from, to } = subscriptionWindow(localDay());
    const [tasks, events] = await Promise.all([
      this.db.task.findMany({
        where: { dueDay: { gte: from }, OR: [{ startDay: { lte: to } }, { startDay: null, dueDay: { lte: to } }] },
        select: { id: true, title: true, startDay: true, dueDay: true, startMinute: true, endMinute: true, createdAt: true, updatedAt: true },
        orderBy: { id: "asc" },
      }),
      this.db.calendarEvent.findMany({
        where: { startDay: { lte: to }, OR: [{ endDay: null, startDay: { gte: from } }, { endDay: { gte: from } }] },
        select: { id: true, title: true, startDay: true, endDay: true, startMinute: true, endMinute: true, createdAt: true, updatedAt: true },
        orderBy: { id: "asc" },
      }),
    ]);
    return calendarFeed([
      ...tasks.flatMap(task => task.dueDay ? [{
        ...task, kind: "task" as const, start: task.startDay ?? task.dueDay, end: task.dueDay,
      }] : []),
      ...events.map(event => ({ ...event, kind: "event" as const, start: event.startDay, end: event.endDay ?? event.startDay })),
    ]);
  }

  @Get()
  async list(@Query("month") month?: string, @Query("from") from?: string, @Query("to") to?: string) {
    const { start, end } = calendarRange(month, from, to);
    return this.db.calendarEvent.findMany({
      where: {
        startDay: { lte: end },
        OR: [{ endDay: null, startDay: { gte: start } }, { endDay: { gte: start } }],
      },
      include: { project: { select: { id: true, name: true } } },
      orderBy: [{ startDay: "asc" }, { id: "asc" }],
    });
  }

  @Post()
  create(@Body(new ZodPipe(CreateEvent)) dto: z.infer<typeof CreateEvent>) {
    validateSlot(dto.startDay, dto, dto.endDay);
    return this.db.calendarEvent.create({ data: dto, include: { project: { select: { id: true, name: true } } } });
  }

  @Patch(":id")
  async update(@Param("id", ParseIntPipe) id: number, @Body(new ZodPipe(UpdateEvent)) dto: z.infer<typeof UpdateEvent>) {
    const current = await this.db.calendarEvent.findUnique({ where: { id } });
    if (!current) throw new NotFoundException("日历事项不存在");
    const {moveRange,expectedUpdatedAt,...fields}=dto;
    if(expectedUpdatedAt && current.updatedAt.toISOString()!==expectedUpdatedAt)throw new ConflictException("日程已被修改，请刷新后重试");
    const startDay = dto.startDay ?? current.startDay;
    if(moveRange && current.endDay)fields.endDay=translateDay(current.endDay,current.startDay,startDay);
    const endDay = fields.endDay !== undefined ? fields.endDay : current.endDay;
    if (endDay && endDay < startDay) throw new BadRequestException("结束日期不能早于开始日期");
    validateSlot(startDay, { ...current, ...dto }, endDay);
    return this.db.calendarEvent.update({ where: { id,updatedAt:current.updatedAt }, data: fields, include: { project: { select: { id: true, name: true } } } });
  }

  @Delete(":id")
  async remove(@Param("id", ParseIntPipe) id: number) {
    return recycle(this.db,"event",id);
  }
}

import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseIntPipe, Patch, Post, Query } from "@nestjs/common";
import { calendarRange, timeFields, validateSlot } from "../../common/calendar";
import { isRealDay } from "@lifeos/shared";
import { z } from "zod";
import { ZodPipe } from "../../common/zod.pipe";
import { PrismaService } from "../../prisma/prisma.service";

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
    const startDay = dto.startDay ?? current.startDay;
    const endDay = dto.endDay !== undefined ? dto.endDay : current.endDay;
    if (endDay && endDay < startDay) throw new BadRequestException("结束日期不能早于开始日期");
    validateSlot(startDay, { ...current, ...dto }, endDay);
    return this.db.calendarEvent.update({ where: { id }, data: dto, include: { project: { select: { id: true, name: true } } } });
  }

  @Delete(":id")
  async remove(@Param("id", ParseIntPipe) id: number) {
    await this.db.calendarEvent.delete({ where: { id } });
    return { ok: true };
  }
}

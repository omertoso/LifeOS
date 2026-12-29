import { BadRequestException } from "@nestjs/common";
import { isRealDay, localMonth } from "@lifeos/shared";
import { z } from "zod";

export const timeFields = {
  startMinute: z.number().int().min(0).max(1439).nullish(),
  endMinute: z.number().int().min(1).max(1440).nullish(),
};

type Slot = { startMinute?: number | null; endMinute?: number | null };

export function validateSlot(day: string | null | undefined, slot: Slot, endDay?: string | null) {
  const { startMinute, endMinute } = slot;
  if (startMinute == null && endMinute == null) return;
  if (!day || (endDay && endDay !== day)) throw new BadRequestException("请为时间段选择同一天");
  if (startMinute == null || endMinute == null || startMinute >= endMinute) {
    throw new BadRequestException("请同时设置开始和结束时间，结束时间要晚于开始时间");
  }
}

/** 周视图以及月历首尾的补齐日期都可能跨月。保留旧客户端按月份取数的接口。 */
export function calendarRange(month?: string, from?: string, to?: string) {
  if (from !== undefined || to !== undefined) {
    if (!from || !to || !isRealDay(from) || !isRealDay(to) || from > to ||
        Date.parse(to) - Date.parse(from) > 41 * 86400000) {
      throw new BadRequestException("请选择不超过 42 天的有效日历范围");
    }
    return { start: from, end: to };
  }
  const key = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : localMonth();
  const last = new Date(Number(key.slice(0, 4)), Number(key.slice(5)), 0).getDate();
  return { start: key + "-01", end: key + "-" + last };
}

// Shift both ends by the same number of civil days, independent of DST.
export function translateDay(day:string,from:string,to:string){
 const date=new Date(Date.parse(day)+Date.parse(to)-Date.parse(from));
 if(!Number.isFinite(date.getTime()) || date.getUTCFullYear()<1 || date.getUTCFullYear()>9999)
   throw new BadRequestException("平移日期超出范围");
 return date.toISOString().slice(0,10);
}

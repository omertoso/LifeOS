import { z } from "zod";
export function areaState(tags: string | null) {
  const values = tags?.split(/[,，]/).map((t) => t.trim());
  return values?.includes("归档领域") ? "archived" : values?.includes("生活领域") ? "active" : null;
}
export function focusHeader(body: string) {
  const match = /^开始时间 ([^\r\n ]+)\r?\n专注时长 (\d+) 分 (\d{1,2}) 秒(?:\r?\n|$)/.exec(body);
  if (!match || !z.string().datetime().safeParse(match[1]).success || Number(match[3]) >= 60) return null;
  const seconds = Number(match[2]) * 60 + Number(match[3]);
  return Number.isSafeInteger(seconds) && seconds > 0 ? { started: match[1]!, seconds } : null;
}

export const weekPrefix = "area_week/";
export function parseWeek(body: string) {
  const match = /^理想投入 (\d+) 分钟\r?\n保底投入 (\d+) 分钟\r?\n\r?\n([\s\S]*)$/.exec(body);
  if (!match) return null;
  const ideal = Number(match[1]), protectedMinutes = Number(match[2]);
  if (ideal > 10080 || protectedMinutes > ideal) return null;
  return { ideal, protectedMinutes, reason: match[3] ?? "" };
}

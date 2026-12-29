import { isRealDay } from "@lifeos/shared";

type CalendarItem = {
  id: number;
  title: string;
  kind: "task" | "event";
  start: string;
  end: string;
  startMinute: number | null;
  endMinute: number | null;
  createdAt: Date;
  updatedAt: Date;
};

function dayOffset(day: string, offset: number) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
const compactDay = (day: string) => day.replaceAll("-", "");
const stamp = (date: Date) => date.toISOString().replace(/[-:]|\.\d{3}/g, "");
const clock = (day: string, minute: number) => {
  const next = minute >= 1440;
  const hours = String(Math.floor(minute / 60) % 24).padStart(2, "0");
  const minutes = String(minute % 60).padStart(2, "0");
  return compactDay(next ? dayOffset(day, 1) : day) + "T" + hours + minutes + "00";
};
const text = (value: string) => value.replaceAll("\\", "\\\\").replace(/[;,]/g, "\\$&")
  .replace(/\r\n|\r|\n/g, "\\n").replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");

function fold(line: string) {
  let bytes = 0;
  let result = "";
  for (const char of line) {
    const length = Buffer.byteLength(char);
    if (bytes + length > 75) {
      result += "\r\n ";
      bytes = 1;
    }
    result += char;
    bytes += length;
  }
  return result;
}

export function subscriptionWindow(today: string) {
  return { from: dayOffset(today, -90), to: dayOffset(today, 365) };
}

export function calendarFeed(items: CalendarItem[]) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//LifeOS//Calendar//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:LifeOS"];
  for (const item of items) {
    if (!isRealDay(item.start) || !isRealDay(item.end) || item.end < item.start || item.end === "9999-12-31") continue;
    const isTimed = item.startMinute != null && item.endMinute != null &&
      Number.isInteger(item.startMinute) && Number.isInteger(item.endMinute) &&
      item.startMinute >= 0 && item.startMinute < 1440 && item.endMinute > item.startMinute && item.endMinute <= 1440 &&
      (item.kind === "event" || item.start === item.end);
    lines.push(
      "BEGIN:VEVENT",
      `UID:lifeos-${item.kind}-${item.id}-${stamp(item.createdAt)}@lifeos.local`,
      "DTSTAMP:" + stamp(item.updatedAt),
      "LAST-MODIFIED:" + stamp(item.updatedAt),
      "SUMMARY:" + text((item.kind === "task" ? "任务 · " : "日程 · ") + item.title),
      isTimed ? "DTSTART:" + clock(item.start, item.startMinute!) : "DTSTART;VALUE=DATE:" + compactDay(item.start),
      isTimed ? "DTEND:" + clock(item.end, item.endMinute!) : "DTEND;VALUE=DATE:" + compactDay(dayOffset(item.end, 1)),
      "DESCRIPTION:来源 LifeOS，回 LifeOS 编辑。",
      "END:VEVENT",
    );
  }
  return [...lines, "END:VCALENDAR"].map(fold).join("\r\n") + "\r\n";
}

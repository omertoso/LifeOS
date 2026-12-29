import { dayDiff } from "@lifeos/shared";

export function reminderWindow(today: string, item: {dueDay: string; remindDaysBefore: number}) {
  const daysLeft = dayDiff(today, item.dueDay);
  return { daysLeft, expiring: daysLeft >= 0 && daysLeft <= item.remindDaysBefore };
}

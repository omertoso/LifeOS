-- Local wall-clock minutes. Both columns stay NULL for existing all-day items.
ALTER TABLE "Task" ADD COLUMN "startMinute" INTEGER;
ALTER TABLE "Task" ADD COLUMN "endMinute" INTEGER;
ALTER TABLE "CalendarEvent" ADD COLUMN "startMinute" INTEGER;
ALTER TABLE "CalendarEvent" ADD COLUMN "endMinute" INTEGER;

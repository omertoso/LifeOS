ALTER TABLE "Renewal" ADD COLUMN "calendarPeriod" TEXT;
ALTER TABLE "Renewal" ADD COLUMN "anchorDay" INTEGER;
ALTER TABLE "Renewal" ADD COLUMN "completedAt" DATETIME;
ALTER TABLE "RenewalHook" ADD COLUMN "receiptMode" TEXT NOT NULL DEFAULT 'http';
ALTER TABLE "RenewalDelivery" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'sent';

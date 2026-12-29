ALTER TABLE Goal ADD COLUMN objective TEXT;
ALTER TABLE Note ADD COLUMN reportKey TEXT;
CREATE UNIQUE INDEX "Note_reportKey_key" ON "Note"("reportKey");
ALTER TABLE ReadingPlan ADD COLUMN label TEXT NOT NULL DEFAULT '英语积累';
ALTER TABLE ReadingArticle ADD COLUMN planId INTEGER;
UPDATE ReadingArticle SET planId=1 WHERE day IS NOT NULL;
DROP INDEX "ReadingArticle_day_key";
CREATE UNIQUE INDEX "ReadingArticle_planId_day_key" ON "ReadingArticle"("planId","day");
CREATE TABLE "RenewalHook" (
 "id" INTEGER PRIMARY KEY NOT NULL, "url" TEXT NOT NULL, "lastError" TEXT, "sentAt" DATETIME
);
CREATE TABLE "RenewalDelivery" (
 "key" TEXT PRIMARY KEY NOT NULL, "sentAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE "ReadingPlan" ADD COLUMN "mode" TEXT NOT NULL DEFAULT 'daily';
ALTER TABLE "ReadingPlan" ADD COLUMN "readerMode" TEXT NOT NULL DEFAULT 'study';
ALTER TABLE "ReadingPlan" ADD COLUMN "lastSuccess" DATETIME;
ALTER TABLE "ReadingHighlight" ADD COLUMN "startOffset" INTEGER NOT NULL DEFAULT -1;
ALTER TABLE "ReadingHighlight" ADD COLUMN "endOffset" INTEGER NOT NULL DEFAULT -1;
DROP INDEX "ReadingHighlight_articleId_paragraph_key";
CREATE UNIQUE INDEX "ReadingHighlight_articleId_paragraph_startOffset_endOffset_key" ON "ReadingHighlight"("articleId","paragraph","startOffset","endOffset");
CREATE INDEX "ReadingArticle_day_id_idx" ON "ReadingArticle"("day","id");

CREATE TABLE "ReadingReceipt" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "planId" INTEGER NOT NULL REFERENCES "ReadingPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "articleId" INTEGER NOT NULL REFERENCES "ReadingArticle"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "receivedDay" TEXT,
  "dailySlot" TEXT
);
CREATE UNIQUE INDEX "ReadingReceipt_planId_articleId_key" ON "ReadingReceipt"("planId","articleId");
CREATE UNIQUE INDEX "ReadingReceipt_planId_dailySlot_key" ON "ReadingReceipt"("planId","dailySlot");
CREATE INDEX "ReadingReceipt_articleId_idx" ON "ReadingReceipt"("articleId");
CREATE INDEX "ReadingReceipt_receivedDay_idx" ON "ReadingReceipt"("receivedDay");
INSERT INTO "ReadingReceipt"("planId","articleId","receivedDay","dailySlot")
SELECT a."planId",a."id",a."day",a."day" FROM "ReadingArticle" a JOIN "ReadingPlan" p ON p."id"=a."planId";

CREATE TABLE "ReadingWordContext" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "wordId" INTEGER NOT NULL REFERENCES "ReadingWord"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "articleId" INTEGER NOT NULL REFERENCES "ReadingArticle"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "paragraph" INTEGER NOT NULL,
  "offset" INTEGER NOT NULL,
  "text" TEXT NOT NULL
);
CREATE UNIQUE INDEX "ReadingWordContext_wordId_articleId_paragraph_offset_key" ON "ReadingWordContext"("wordId","articleId","paragraph","offset");
CREATE INDEX "ReadingWordContext_articleId_idx" ON "ReadingWordContext"("articleId");

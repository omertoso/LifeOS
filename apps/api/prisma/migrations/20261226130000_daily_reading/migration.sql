-- CreateTable
CREATE TABLE "ReadingPlan" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT DEFAULT 1,
    "url" TEXT NOT NULL,
    "hour" INTEGER NOT NULL DEFAULT 8,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastAttempt" DATETIME,
    "lastError" TEXT,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "ReadingArticle" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "day" TEXT,
    "sourceKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "url" TEXT,
    "body" TEXT NOT NULL,
    "bookmark" INTEGER NOT NULL DEFAULT 0,
    "readAt" DATETIME
);

-- CreateTable
CREATE TABLE "ReadingHighlight" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "articleId" INTEGER NOT NULL,
    "paragraph" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    CONSTRAINT "ReadingHighlight_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "ReadingArticle" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ReadingWord" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "word" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "context" TEXT NOT NULL,
    "level" INTEGER NOT NULL DEFAULT 0,
    "nextReview" TEXT NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "ReadingArticle_day_key" ON "ReadingArticle"("day");

-- CreateIndex
CREATE UNIQUE INDEX "ReadingArticle_sourceKey_key" ON "ReadingArticle"("sourceKey");

-- CreateIndex
CREATE UNIQUE INDEX "ReadingHighlight_articleId_paragraph_key" ON "ReadingHighlight"("articleId", "paragraph");

-- CreateIndex
CREATE UNIQUE INDEX "ReadingWord_word_key" ON "ReadingWord"("word");

-- CreateIndex
CREATE INDEX "ReadingWord_nextReview_idx" ON "ReadingWord"("nextReview");


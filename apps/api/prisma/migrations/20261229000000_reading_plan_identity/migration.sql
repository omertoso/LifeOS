PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;

CREATE TEMP TABLE reading_plan_sequence_before AS
SELECT seq FROM sqlite_sequence WHERE name = 'ReadingPlan';

CREATE TABLE "new_ReadingPlan" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "label" TEXT NOT NULL DEFAULT '英语积累',
    "url" TEXT NOT NULL,
    "hour" INTEGER NOT NULL DEFAULT 8,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastAttempt" DATETIME,
    "lastError" TEXT,
    "mode" TEXT NOT NULL DEFAULT 'daily',
    "readerMode" TEXT NOT NULL DEFAULT 'study',
    "lastSuccess" DATETIME,
    "updatedAt" DATETIME NOT NULL
);

INSERT INTO "new_ReadingPlan" ("id", "label", "url", "hour", "enabled", "lastAttempt", "lastError", "mode", "readerMode", "lastSuccess", "updatedAt")
SELECT "id", "label", "url", "hour", "enabled", "lastAttempt", "lastError", "mode", "readerMode", "lastSuccess", "updatedAt"
FROM "ReadingPlan";

DROP TABLE "ReadingPlan";
ALTER TABLE "new_ReadingPlan" RENAME TO "ReadingPlan";

UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM reading_plan_sequence_before), seq))
WHERE name = 'ReadingPlan';
INSERT INTO sqlite_sequence (name, seq)
SELECT 'ReadingPlan', seq FROM reading_plan_sequence_before
WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'ReadingPlan');
DROP TABLE reading_plan_sequence_before;

PRAGMA foreign_key_check;
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

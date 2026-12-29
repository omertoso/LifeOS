PRAGMA foreign_keys=OFF;

CREATE TEMP TABLE goal_sequence_before AS
SELECT name, seq FROM sqlite_sequence WHERE name IN ('Goal', 'GoalProgress');

CREATE TABLE "new_Goal" (
  "objective" TEXT,
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "title" TEXT NOT NULL,
  "why" TEXT,
  "targetValue" REAL NOT NULL DEFAULT 100,
  "progressValue" REAL NOT NULL DEFAULT 0,
  "baseline" REAL,
  "precision" INTEGER NOT NULL DEFAULT 0,
  "unit" TEXT,
  "deadline" TEXT,
  "stage" TEXT NOT NULL DEFAULT 'active',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "doneAt" DATETIME
);
INSERT INTO "new_Goal" ("objective","id","title","why","targetValue","progressValue","unit","deadline","stage","createdAt","doneAt")
SELECT "objective","id","title","why","targetValue","progressValue","unit","deadline","stage","createdAt","doneAt" FROM "Goal";

CREATE TABLE "new_GoalProgress" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "goalId" INTEGER NOT NULL,
  "delta" REAL NOT NULL,
  "valueAfter" REAL NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'bump',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GoalProgress_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "Goal" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_GoalProgress" ("id","goalId","delta","valueAfter","source","createdAt")
SELECT "id","goalId","delta","valueAfter","source","createdAt" FROM "GoalProgress";

DROP TABLE "GoalProgress";
DROP TABLE "Goal";
ALTER TABLE "new_Goal" RENAME TO "Goal";
ALTER TABLE "new_GoalProgress" RENAME TO "GoalProgress";
CREATE INDEX "GoalProgress_goalId_createdAt_idx" ON "GoalProgress"("goalId", "createdAt");

UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE(
  (SELECT old.seq FROM goal_sequence_before old WHERE old.name = sqlite_sequence.name), seq
)) WHERE name IN ('Goal', 'GoalProgress');
INSERT INTO sqlite_sequence (name, seq)
SELECT name, seq FROM goal_sequence_before old
WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence cur WHERE cur.name = old.name);
DROP TABLE goal_sequence_before;

PRAGMA foreign_key_check;
PRAGMA foreign_keys=ON;

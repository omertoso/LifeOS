-- Cross-module links intentionally use typed ids so the same association UI can
-- connect modules without forcing unrelated records into foreign-key columns.
CREATE TABLE "EntityLink" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "sourceType" TEXT NOT NULL,
    "sourceId" INTEGER NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" INTEGER NOT NULL,
    "relation" TEXT NOT NULL DEFAULT 'related',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "EntityLink_sourceType_sourceId_targetType_targetId_relation_key"
ON "EntityLink"("sourceType", "sourceId", "targetType", "targetId", "relation");
CREATE INDEX "EntityLink_sourceType_sourceId_idx" ON "EntityLink"("sourceType", "sourceId");
CREATE INDEX "EntityLink_targetType_targetId_idx" ON "EntityLink"("targetType", "targetId");

CREATE TABLE "GoalProgress" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "goalId" INTEGER NOT NULL,
    "delta" INTEGER NOT NULL,
    "valueAfter" INTEGER NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'bump',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GoalProgress_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "Goal" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "GoalProgress_goalId_createdAt_idx" ON "GoalProgress"("goalId", "createdAt");

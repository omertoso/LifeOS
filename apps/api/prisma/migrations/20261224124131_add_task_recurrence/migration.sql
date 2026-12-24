-- CreateTable
CREATE TABLE "TaskRecurrence" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "taskId" INTEGER NOT NULL,
    "freq" TEXT NOT NULL,
    "weekdays" TEXT,
    "monthDay" INTEGER,
    "startDay" TEXT NOT NULL,
    "endDay" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "TaskRecurrence_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TaskOccurrence" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "taskId" INTEGER NOT NULL,
    "day" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "actedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TaskOccurrence_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "TaskRecurrence_taskId_key" ON "TaskRecurrence"("taskId");

-- CreateIndex
CREATE INDEX "TaskOccurrence_taskId_day_idx" ON "TaskOccurrence"("taskId", "day" DESC);

-- CreateIndex
CREATE INDEX "TaskOccurrence_actedAt_idx" ON "TaskOccurrence"("actedAt");

-- CreateIndex
CREATE UNIQUE INDEX "TaskOccurrence_taskId_day_key" ON "TaskOccurrence"("taskId", "day");

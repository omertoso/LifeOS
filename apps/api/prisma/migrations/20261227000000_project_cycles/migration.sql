CREATE TABLE "Cycle" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "projectId" INTEGER NOT NULL REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "goal" TEXT NOT NULL,
  "startDay" TEXT NOT NULL,
  "endDay" TEXT NOT NULL,
  "closedAt" DATETIME,
  "snapshot" TEXT
);
CREATE INDEX "Cycle_projectId_startDay_idx" ON "Cycle"("projectId","startDay");
ALTER TABLE "Task" ADD COLUMN "cycleId" INTEGER REFERENCES "Cycle"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Task_cycleId_idx" ON "Task"("cycleId");
CREATE TRIGGER clear_cycle_on_project_change AFTER UPDATE OF projectId ON Task
WHEN OLD.projectId IS NOT NEW.projectId AND NEW.cycleId IS NOT NULL
BEGIN
  UPDATE Task SET cycleId = NULL WHERE id = NEW.id;
END;

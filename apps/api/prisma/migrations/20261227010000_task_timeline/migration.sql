ALTER TABLE "Task" ADD COLUMN "startDay" TEXT;
CREATE TABLE "TaskDependency" (
  "beforeId" INTEGER NOT NULL REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "afterId" INTEGER NOT NULL REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY ("beforeId", "afterId"),
  CHECK ("beforeId" <> "afterId")
);
CREATE INDEX "TaskDependency_afterId_idx" ON "TaskDependency"("afterId");
CREATE TRIGGER clear_task_links_on_project_change AFTER UPDATE OF projectId ON Task
WHEN OLD.projectId IS NOT NEW.projectId
BEGIN
  DELETE FROM TaskDependency WHERE beforeId = NEW.id OR afterId = NEW.id;
END;

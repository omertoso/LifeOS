import { Module } from "@nestjs/common";
import { TasksController } from "./tasks.controller";
import { TaskRecurrencesController } from "./task-recurrences.controller";
import { TaskRecurrenceScheduler } from "./task-recurrence.scheduler";

@Module({ controllers: [TasksController, TaskRecurrencesController], providers: [TaskRecurrenceScheduler] })
export class TasksModule {}

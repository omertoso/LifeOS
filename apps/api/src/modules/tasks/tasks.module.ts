import {BatchController} from "./batch.controller";
import { Module } from "@nestjs/common";
import { TasksController } from "./tasks.controller";
import { TaskRecurrencesController } from "./task-recurrences.controller";
import { TaskRecurrenceScheduler } from "./task-recurrence.scheduler";

@Module({ controllers: [BatchController, TasksController, TaskRecurrencesController], providers: [TaskRecurrenceScheduler] })
export class TasksModule {}

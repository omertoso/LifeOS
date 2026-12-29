import { ReadingModule } from "./modules/reading/reading.module";
import { Module } from "@nestjs/common";
import { ScheduleModule } from "@nestjs/schedule";
import { PrismaModule } from "./prisma/prisma.module";
import { OverviewModule } from "./modules/overview/overview.module";
import { TasksModule } from "./modules/tasks/tasks.module";
import { HabitsModule } from "./modules/habits/habits.module";
import { LedgerModule } from "./modules/ledger/ledger.module";
import { DiaryModule } from "./modules/diary/diary.module";
import { GoalsModule } from "./modules/goals/goals.module";
import { MonitorsModule } from "./modules/monitors/monitors.module";
import { ProjectsModule } from "./modules/projects/projects.module";
import { NotesModule } from "./modules/notes/notes.module";
import { RenewalsModule } from "./modules/renewals/renewals.module";
import { LeadsModule } from "./modules/leads/leads.module";
import { ReportsModule } from "./modules/reports/reports.module";
import { BackupModule } from "./modules/backup/backup.module";
import { HealthModule } from "./modules/health/health.module";
import { ContactsModule } from "./modules/contacts/contacts.module";
import { SearchModule } from "./modules/search/search.module";
import { LinksModule } from "./modules/links/links.module";
import { CalendarEventsModule } from "./modules/calendar-events/calendar-events.module";

@Module({
  imports: [
    ScheduleModule.forRoot(process.env.LIFEOS_DISABLE_SCHEDULES === "1"
      ? { intervals: false, timeouts: false, cronJobs: false }
      : {}),
    PrismaModule,
    OverviewModule,
    TasksModule,
    HabitsModule,
    LedgerModule,
    DiaryModule,
    GoalsModule,
    ReadingModule,
    MonitorsModule,
    ProjectsModule,
    NotesModule,
    RenewalsModule,
    LeadsModule,
    ReportsModule,
    BackupModule,
    HealthModule,
    ContactsModule,
    SearchModule,
    LinksModule,
    CalendarEventsModule,
  ],
})
export class AppModule {}

import { PreferencesController } from "./preferences.controller";
import { PlanningController } from "./planning.controller";
import { WorkbenchController } from "./workbench.controller";
import { Global, Module } from "@nestjs/common";
import { NotesController } from "./notes.controller";

@Global()
@Module({ controllers: [PreferencesController, NotesController, WorkbenchController, PlanningController] })
export class NotesModule {}

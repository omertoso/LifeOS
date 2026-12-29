import { TimelineController } from "./timeline.controller";
import { CyclesController } from "./cycles.controller";
import { Global, Module } from "@nestjs/common";
import { MilestonesController, ProjectsController } from "./projects.controller";

@Global()
@Module({ controllers: [TimelineController, CyclesController, ProjectsController, MilestonesController] })
export class ProjectsModule {}

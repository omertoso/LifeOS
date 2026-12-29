import {RecycleController} from "./recycle";
import { Global, Module } from "@nestjs/common";
import { BackupController, BackupService } from "./backup.controller";

@Global()
@Module({
  controllers: [BackupController, RecycleController],
  providers: [BackupService],
  exports: [BackupService],
})
export class BackupModule {}

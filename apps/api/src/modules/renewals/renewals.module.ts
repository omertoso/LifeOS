import { RenewalNotifier, RenewalWebhookController } from "./webhook";
import { Global, Module } from "@nestjs/common";
import { RenewalsController } from "./renewals.controller";

@Global()
@Module({ controllers: [RenewalsController, RenewalWebhookController], providers: [RenewalNotifier] })
export class RenewalsModule {}

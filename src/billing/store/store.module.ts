import { Module } from '@nestjs/common';
import { BillingModule } from '../billing.module.js';
import { StoreController } from './store.controller.js';

/** /api/store, /api/orders, /api/billing: the client area's store and billing. Same services as the admin API. */
@Module({
  imports: [BillingModule],
  controllers: [StoreController],
})
export class StoreModule {}

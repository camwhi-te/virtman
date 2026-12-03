import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HostsModule } from '../hosts/hosts.module.js';
import { User } from '../users/user.entity.js';
import { Vm } from '../vms/vm.entity.js';
import { VmsModule } from '../vms/vms.module.js';
import { BillingLogService } from './billing-log.service.js';
import { BillingWorker } from './billing.worker.js';
import { BillingPrice } from './catalog/billing-price.entity.js';
import { BillingProduct } from './catalog/billing-product.entity.js';
import { CatalogService } from './catalog/catalog.service.js';
import { OsImage, OsImageTemplate } from './catalog/os-image.entity.js';
import { OsImagesService } from './catalog/os-images.service.js';
import { LogBilling } from './log-billing.entity.js';
import { BillingCustomer } from './mirror/billing-customer.entity.js';
import { BillingInvoice } from './mirror/billing-invoice.entity.js';
import { BillingPayment } from './mirror/billing-payment.entity.js';
import { BillingSubscription } from './mirror/billing-subscription.entity.js';
import { BillingSyncState } from './mirror/billing-sync-state.entity.js';
import { StripeMirrorService } from './mirror/stripe-mirror.service.js';
import { StripeSyncService } from './mirror/stripe-sync.service.js';
import { BillingOrder } from './orders/billing-order.entity.js';
import { OrdersService } from './orders/orders.service.js';
import { LifecycleService } from './provisioning/lifecycle.service.js';
import { PlacementService } from './provisioning/placement.service.js';
import { ProvisioningService } from './provisioning/provisioning.service.js';
import { BillingRecordsService } from './records/billing-records.service.js';
import { Host } from '../hosts/host.entity.js';
import { stripeClientProvider } from './stripe.client.js';
import { StripeService } from './stripe.service.js';

const services = [
  StripeService,
  BillingLogService,
  StripeMirrorService,
  StripeSyncService,
  CatalogService,
  OsImagesService,
  OrdersService,
  PlacementService,
  ProvisioningService,
  LifecycleService,
  BillingRecordsService,
];

/**
 * Billing through Stripe: the catalog, the mirror of Stripe and its sync,
 * the store's orders, provisioning and the lifecycle. Used by the admin
 * API, the client API and the worker; no timers (see BillingWorkerModule).
 */
@Module({
  imports: [
    HostsModule,
    VmsModule,
    TypeOrmModule.forFeature([
      BillingProduct, BillingPrice, OsImage, OsImageTemplate, BillingCustomer, BillingSubscription, BillingInvoice, BillingPayment,
      BillingOrder, BillingSyncState, LogBilling, User, Vm, Host,
    ]),
  ],
  providers: [stripeClientProvider, ...services],
  exports: services,
})
export class BillingModule {}

/** The billing worker. Only the app imports it: the CLI shouldn't start timers. */
@Module({
  imports: [ScheduleModule.forRoot(), BillingModule],
  providers: [BillingWorker],
})
export class BillingWorkerModule {}

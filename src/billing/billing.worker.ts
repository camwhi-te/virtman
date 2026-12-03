import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import type { Env } from '../config/env.js';
import { StripeMirrorService } from './mirror/stripe-mirror.service.js';
import { StripeSyncService } from './mirror/stripe-sync.service.js';
import { OrdersService } from './orders/orders.service.js';
import { LifecycleService } from './provisioning/lifecycle.service.js';
import { ProvisioningService } from './provisioning/provisioning.service.js';

const INTERVAL_NAME = 'billing';
const FIRST_RUN_DELAY_MS = 10_000;

/**
 * The billing loop, every BILLING_SYNC_INTERVAL_SECONDS (0 turns it off):
 * 1. read new Stripe events into the mirror (everything again every
 *    BILLING_RECONCILE_MINUTES);
 * 2. ask Stripe about checkouts that should have ended;
 * 3. provision paid orders;
 * 4. apply the lifecycle: suspend, restore, delete.
 * A failing step doesn't stop the later ones. Runs never overlap.
 */
@Injectable()
export class BillingWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(BillingWorker.name);
  private running: Promise<void> | null = null;
  private firstRun: NodeJS.Timeout | null = null;
  private lastReconcile = 0;

  constructor(
    private readonly mirror: StripeMirrorService,
    private readonly sync: StripeSyncService,
    private readonly orders: OrdersService,
    private readonly provisioning: ProvisioningService,
    private readonly lifecycle: LifecycleService,
    private readonly scheduler: SchedulerRegistry,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async onApplicationBootstrap() {
    const interrupted = await this.provisioning.recoverInterrupted();
    if (interrupted) this.logger.warn(`${interrupted} order(s) were being provisioned when virtman stopped: marked failed for an admin to check`);
    const seconds = this.config.get('BILLING_SYNC_INTERVAL_SECONDS', { infer: true });
    if (!this.mirror.configured) {
      this.logger.log('Billing worker is off: STRIPE_SECRET_KEY is not set');
      return;
    }
    if (!seconds) {
      this.logger.log('Billing worker is off (BILLING_SYNC_INTERVAL_SECONDS=0)');
      return;
    }
    this.scheduler.addInterval(INTERVAL_NAME, setInterval(() => void this.run(), seconds * 1000));
    this.firstRun = setTimeout(() => void this.run(), FIRST_RUN_DELAY_MS);
    this.logger.log(`Billing worker every ${seconds} seconds`);
  }

  async onApplicationShutdown() {
    if (this.firstRun) clearTimeout(this.firstRun);
    if (this.scheduler.doesExist('interval', INTERVAL_NAME)) this.scheduler.deleteInterval(INTERVAL_NAME);
    await this.running;
  }

  run(): Promise<void> {
    this.running ??= this.pass().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async pass() {
    const reconcileMs = this.config.get('BILLING_RECONCILE_MINUTES', { infer: true }) * 60_000;
    await this.step('Stripe sync', async () => {
      if (Date.now() - this.lastReconcile >= reconcileMs) {
        await this.sync.reconcile();
        this.lastReconcile = Date.now();
      } else {
        await this.sync.pollEvents();
      }
    });
    await this.step('Checkouts', () => this.orders.checkStaleCheckouts());
    await this.step('Provisioning', () => this.provisioning.kick());
    await this.step('Lifecycle', async () => {
      const r = await this.lifecycle.run();
      if (r.suspended || r.unsuspended || r.terminated || r.cancelled || r.failed) {
        this.logger.log(`Lifecycle: ${r.suspended} suspended, ${r.unsuspended} restored, ${r.terminated} deleted, ${r.cancelled} cancelled, ${r.failed} failed`);
      }
    });
  }

  private async step(name: string, fn: () => Promise<unknown>) {
    try {
      await fn();
    } catch (error) {
      this.logger.error(`${name} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

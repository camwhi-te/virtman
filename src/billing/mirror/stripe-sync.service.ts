import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type Stripe from 'stripe';
import type { Repository } from 'typeorm';
import { BillingLogService, type BillingSource } from '../billing-log.service.js';
import { BillingPrice } from '../catalog/billing-price.entity.js';
import { BillingProduct } from '../catalog/billing-product.entity.js';
import { BillingOrder } from '../orders/billing-order.entity.js';
import { OrdersService } from '../orders/orders.service.js';
import { BillingInvoice } from './billing-invoice.entity.js';
import { BillingSyncState } from './billing-sync-state.entity.js';
import { StripeMirrorService } from './stripe-mirror.service.js';

const STATE_ID = 'stripe';

export interface SyncStatus {
  configured: boolean;
  lastEventId: string | null;
  eventsSyncedAt: Date | null;
  reconciledAt: Date | null;
  ok: boolean | null;
  error: string | null;
}

export interface ReconcileCounts {
  products: number;
  prices: number;
  customers: number;
  subscriptions: number;
  invoices: number;
  payments: number;
  checkouts: number;
}

/** Stripe object types the mirror keeps, by the event's `data.object.object`. */
type Kind = 'product' | 'price' | 'customer' | 'subscription' | 'invoice' | 'charge' | 'checkout.session' | 'refund';

/**
 * Keeps the mirror in step with Stripe without webhooks:
 * - `pollEvents()` reads the events since the last one applied (Stripe keeps
 *   30 days of them) and re-reads each object they mention, once, so the
 *   mirror holds the object as it is now rather than as the event saw it;
 * - `reconcile()` re-reads everything, for what events can't say (and the
 *   first run, and a cursor older than 30 days).
 * Runs never overlap: a second caller gets the first one's result.
 */
@Injectable()
export class StripeSyncService {
  private readonly logger = new Logger(StripeSyncService.name);
  private running: Promise<unknown> | null = null;

  constructor(
    @InjectRepository(BillingSyncState) private readonly state: Repository<BillingSyncState>,
    @InjectRepository(BillingProduct) private readonly products: Repository<BillingProduct>,
    @InjectRepository(BillingPrice) private readonly prices: Repository<BillingPrice>,
    @InjectRepository(BillingInvoice) private readonly invoices: Repository<BillingInvoice>,
    @InjectRepository(BillingOrder) private readonly orders: Repository<BillingOrder>,
    private readonly mirror: StripeMirrorService,
    private readonly ordersService: OrdersService,
    private readonly log: BillingLogService,
  ) {}

  async status(): Promise<SyncStatus> {
    const row = await this.state.findOneBy({ id: STATE_ID });
    return {
      configured: this.mirror.configured,
      lastEventId: row?.lastEventId ?? null,
      eventsSyncedAt: row?.eventsSyncedAt ?? null,
      reconciledAt: row?.reconciledAt ?? null,
      ok: row?.ok ?? null,
      error: row?.error ?? null,
    };
  }

  /** New events since the last poll; a full reconcile instead on the first run or when the cursor is too old. */
  pollEvents(): Promise<{ events: number } | ReconcileCounts> {
    return this.single(async () => {
      const row = await this.state.findOneBy({ id: STATE_ID });
      if (!row?.lastEventId) return this.reconcileNow();
      try {
        const events = await this.eventsAfter(row.lastEventId);
        await this.applyEvents(events);
        await this.save({ lastEventId: events.at(-1)?.id ?? row.lastEventId, eventsSyncedAt: new Date(), ok: true, error: null });
        return { events: events.length };
      } catch (error) {
        if ((error as { code?: string }).code === 'resource_missing') {
          this.logger.warn('The last Stripe event is gone (older than 30 days): reconciling everything');
          return this.reconcileNow();
        }
        await this.save({ ok: false, error: describe(error) });
        throw error;
      }
    }) as Promise<{ events: number } | ReconcileCounts>;
  }

  /** Re-reads everything from Stripe. */
  reconcile(source?: BillingSource): Promise<ReconcileCounts> {
    return this.single(async () => {
      const counts = await this.reconcileNow();
      if (source) await this.log.record({ event: 'sync.reconciled', subject: { type: 'sync', id: null }, source, details: { ...counts } });
      return counts;
    }) as Promise<ReconcileCounts>;
  }

  private single<T>(fn: () => Promise<T>): Promise<T> {
    if (this.running) return this.running as Promise<T>;
    const run = fn().finally(() => {
      this.running = null;
    });
    this.running = run;
    return run;
  }

  private async reconcileNow(): Promise<ReconcileCounts> {
    const stripe = this.mirror.stripe;
    try {
      // Where events will carry on from: taken first, so nothing in between is missed.
      const newest = (await stripe.events.list({ limit: 1 })).data[0]?.id ?? null;
      const counts: ReconcileCounts = { products: 0, prices: 0, customers: 0, subscriptions: 0, invoices: 0, payments: 0, checkouts: 0 };

      let at = new Date();
      for await (const p of stripe.products.list({ limit: 100 })) {
        if (await this.mirror.objects.run(p.id, () => this.mirror.applyProduct(p, at))) counts.products++;
      }
      at = new Date();
      for await (const p of stripe.prices.list({ limit: 100 })) {
        if (!(await this.products.existsBy({ id: typeof p.product === 'string' ? p.product : p.product.id }))) continue;
        if (await this.mirror.objects.run(p.id, () => this.mirror.applyPrice(p, at))) counts.prices++;
      }
      at = new Date();
      for await (const c of stripe.customers.list({ limit: 100 })) {
        await this.mirror.objects.run(c.id, () => this.mirror.applyCustomer(c, at));
        counts.customers++;
      }
      at = new Date();
      for await (const s of stripe.subscriptions.list({ status: 'all', limit: 100 })) {
        await this.mirror.objects.run(s.id, () => this.mirror.applySubscription(s, at));
        counts.subscriptions++;
      }
      at = new Date();
      for await (const i of stripe.invoices.list({ limit: 100, expand: ['data.payments'] })) {
        await this.mirror.objects.run(i.id!, () => this.mirror.applyInvoice(i, at));
        counts.invoices++;
      }
      at = new Date();
      for await (const c of stripe.charges.list({ limit: 100 })) {
        await this.mirror.objects.run(c.id, () => this.mirror.applyPayment(c, at));
        counts.payments++;
      }
      for (const order of await this.orders.find({ where: { status: 'checkout' }, select: { id: true, checkoutSessionId: true } })) {
        if (!order.checkoutSessionId) continue;
        await this.ordersService.refreshSession(order.checkoutSessionId).catch((e: unknown) => this.logger.warn(`Checkout of order ${order.id}: ${describe(e)}`));
        counts.checkouts++;
      }

      const now = new Date();
      await this.save({ lastEventId: newest, reconciledAt: now, eventsSyncedAt: now, ok: true, error: null });
      return counts;
    } catch (error) {
      await this.save({ ok: false, error: describe(error) });
      throw error;
    }
  }

  /** Every event after `id`, oldest first. */
  private async eventsAfter(id: string): Promise<Stripe.Event[]> {
    const events: Stripe.Event[] = [];
    // `ending_before` pages towards newer events; each page is newest first.
    let cursor = id;
    for (;;) {
      const page = await this.mirror.stripe.events.list({ ending_before: cursor, limit: 100 });
      if (!page.data.length) break;
      events.push(...page.data);
      if (!page.has_more) break;
      cursor = page.data[0].id;
    }
    return events.sort((a, b) => a.created - b.created || (a.id < b.id ? -1 : 1));
  }

  /** Re-reads each object the events mention, once, in the order they first changed. */
  private async applyEvents(events: Stripe.Event[]) {
    const seen = new Map<string, { kind: Kind; deleted: boolean }>();
    for (const event of events) {
      const object = event.data.object as { id?: string; object?: string; charge?: string | { id: string } };
      if (!object?.id || !object.object) continue;
      let kind = object.object as Kind;
      let id = object.id;
      if (kind === 'refund') {
        // A refund changes its charge.
        const charge = typeof object.charge === 'string' ? object.charge : object.charge?.id;
        if (!charge) continue;
        kind = 'charge';
        id = charge;
      }
      const deleted = event.type.endsWith('.deleted');
      seen.set(`${kind}:${id}`, { kind, deleted: deleted || (seen.get(`${kind}:${id}`)?.deleted ?? false) });
    }
    for (const [key, { kind, deleted }] of seen) {
      const id = key.slice(kind.length + 1);
      try {
        await this.applyOne(kind, id, deleted);
      } catch (error) {
        // One object that can't be read (deleted since, say) mustn't stop the rest.
        if ((error as { code?: string }).code === 'resource_missing') await this.applyOne(kind, id, true);
        else throw error;
      }
    }
  }

  private async applyOne(kind: Kind, id: string, deleted: boolean) {
    const at = new Date();
    switch (kind) {
      case 'product':
        if (deleted) await this.products.update({ id }, { active: false, syncedAt: at });
        else await this.mirror.refreshProduct(id);
        return;
      case 'price':
        if (deleted) await this.prices.update({ id }, { active: false, syncedAt: at });
        else await this.mirror.refreshPrice(id);
        return;
      case 'customer':
        if (deleted) await this.mirror.markCustomerDeleted(id, at);
        else await this.mirror.refreshCustomer(id);
        return;
      case 'subscription':
        await this.mirror.refreshSubscription(id);
        return;
      case 'invoice':
        // Only drafts can be deleted: they never counted.
        if (deleted) await this.invoices.delete({ id });
        else await this.mirror.refreshInvoice(id);
        return;
      case 'charge':
        await this.mirror.refreshPayment(id);
        return;
      case 'checkout.session':
        await this.ordersService.refreshSession(id);
        return;
    }
  }

  private async save(changes: Partial<BillingSyncState>) {
    await this.state.upsert({ id: STATE_ID, ...changes, updatedAt: new Date() }, ['id']);
  }
}

function describe(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}

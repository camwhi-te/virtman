import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type Stripe from 'stripe';
import { In, Like, type EntityTarget, type ObjectLiteral, type Repository } from 'typeorm';
import { KeyedMutex } from '../../common/keyed-mutex.js';
import { Exclusive } from '../../database/exclusive.js';
import { User } from '../../users/user.entity.js';
import { diff } from '../../users/user-log.service.js';
import { BillingLogService, STRIPE_SOURCE, type BillingSubject } from '../billing-log.service.js';
import { BillingPrice } from '../catalog/billing-price.entity.js';
import { BillingProduct } from '../catalog/billing-product.entity.js';
import { STRIPE_CLIENT } from '../stripe.client.js';
import { BillingCustomer } from './billing-customer.entity.js';
import { BillingInvoice } from './billing-invoice.entity.js';
import { BillingPayment } from './billing-payment.entity.js';
import { BillingSubscription } from './billing-subscription.entity.js';
import { customerRow, invoiceRow, paymentRow, priceRow, productRow, subscriptionRow } from './stripe-mapping.js';

/** What one upsert did. `stale`: the row was already written from a newer read, so nothing changed. */
export interface Upserted<T> {
  row: T;
  created: boolean;
  changes: Record<string, { from: unknown; to: unknown }>;
  stale: boolean;
}

type Synced = ObjectLiteral & { id: string; syncedAt: Date };

/** Mirror fields whose changes are logged (the rest are noise, like a refreshed URL). */
const LOGGED: Record<string, string[]> = {
  product: ['name', 'description', 'active', 'sortOrder', 'cores', 'memoryMib', 'diskGib', 'ipv4', 'resource', 'unitSize', 'maxQuantity'],
  price: ['unitAmount', 'active'],
  customer: ['email', 'name', 'userId', 'delinquent', 'deleted'],
  subscription: ['status', 'amount', 'cancelAtPeriodEnd', 'cancelAt', 'canceledAt', 'endedAt', 'currentPeriodEnd'],
  invoice: ['status', 'total', 'amountPaid', 'amountRemaining'],
  payment: ['status', 'amountRefunded', 'refunded'],
};

/**
 * Keeps virtman's mirror of Stripe in step: each `refresh*` reads one object
 * from Stripe and writes it; each `apply*` writes an object already read.
 *
 * Races are handled twice over:
 * - reads and writes of one Stripe object are serialized (`objects`, a
 *   per-id mutex), so a later read is always written later;
 * - every write runs in an exclusive transaction that locks the row and
 *   skips it when the row was written from a read newer than this one
 *   (`syncedAt` is when the data was read), so a slow bulk list can't
 *   overwrite what an admin action just recorded.
 */
@Injectable()
export class StripeMirrorService {
  /** Per Stripe object id: anything that reads an object from Stripe and writes it takes this. */
  readonly objects = new KeyedMutex();

  constructor(
    @Inject(STRIPE_CLIENT) private readonly client: Stripe | null,
    @InjectRepository(BillingProduct) private readonly products: Repository<BillingProduct>,
    @InjectRepository(BillingCustomer) private readonly customers: Repository<BillingCustomer>,
    @InjectRepository(BillingInvoice) private readonly invoices: Repository<BillingInvoice>,
    @InjectRepository(BillingPayment) private readonly payments: Repository<BillingPayment>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly exclusive: Exclusive,
    private readonly log: BillingLogService,
  ) {}

  get configured(): boolean {
    return this.client !== null;
  }

  /** The Stripe client, or 503 when STRIPE_SECRET_KEY isn't set. */
  get stripe(): Stripe {
    if (!this.client) throw new ServiceUnavailableException({ message: "Billing isn't set up: STRIPE_SECRET_KEY is missing", code: 'billing-not-configured' });
    return this.client;
  }

  // ------------------------------------------------------------- refresh by id

  refreshProduct(id: string) {
    return this.objects.run(id, async () => {
      const at = new Date();
      return this.applyProduct(await this.stripe.products.retrieve(id), at);
    });
  }

  refreshPrice(id: string) {
    return this.objects.run(id, async () => {
      const at = new Date();
      return this.applyPrice(await this.stripe.prices.retrieve(id), at);
    });
  }

  refreshCustomer(id: string) {
    return this.objects.run(id, async () => {
      const at = new Date();
      const customer = await this.stripe.customers.retrieve(id);
      if (customer.deleted) return this.markCustomerDeleted(id, at);
      return this.applyCustomer(customer, at);
    });
  }

  refreshSubscription(id: string) {
    return this.objects.run(id, async () => {
      const at = new Date();
      return this.applySubscription(await this.stripe.subscriptions.retrieve(id), at);
    });
  }

  refreshInvoice(id: string) {
    return this.objects.run(id, async () => {
      const at = new Date();
      return this.applyInvoice(await this.stripe.invoices.retrieve(id, { expand: ['payments'] }), at);
    });
  }

  refreshPayment(id: string) {
    return this.objects.run(id, async () => {
      const at = new Date();
      return this.applyPayment(await this.stripe.charges.retrieve(id), at);
    });
  }

  // ------------------------------------------------------- apply a read object

  /** Products that aren't virtman's (no `virtman_kind`) are skipped: null. */
  async applyProduct(p: Stripe.Product, fetchedAt: Date): Promise<Upserted<BillingProduct> | null> {
    const row = productRow(p);
    if (!row) return null;
    return this.upsert(BillingProduct, 'product', row, fetchedAt, null);
  }

  /** Prices of products that aren't virtman's, and prices the store can't sell, are skipped: null. */
  async applyPrice(p: Stripe.Price, fetchedAt: Date): Promise<Upserted<BillingPrice> | null> {
    const row = priceRow(p);
    if (!row) return null;
    if (!(await this.products.existsBy({ id: row.productId }))) {
      // The product may be virtman's but not mirrored yet.
      if (!(await this.refreshProduct(row.productId))) return null;
    }
    return this.upsert(BillingPrice, 'price', row, fetchedAt, null);
  }

  async applyCustomer(c: Stripe.Customer, fetchedAt: Date): Promise<Upserted<BillingCustomer>> {
    const row = customerRow(c);
    // Only a user that exists: the column is a foreign key, and metadata can say anything.
    if (row.userId && !(await this.users.existsBy({ id: row.userId }))) row.userId = null;
    return this.upsert(BillingCustomer, 'customer', row, fetchedAt, row.userId);
  }

  async markCustomerDeleted(id: string, fetchedAt: Date): Promise<Upserted<BillingCustomer> | null> {
    const existing = await this.customers.findOneBy({ id });
    if (!existing) return null;
    return this.upsert(BillingCustomer, 'customer', { ...existing, deleted: true }, fetchedAt, existing.userId);
  }

  async applySubscription(s: Stripe.Subscription, fetchedAt: Date): Promise<Upserted<BillingSubscription>> {
    const row = subscriptionRow(s);
    const userId = await this.userOf(row.customerId);
    return this.upsert(BillingSubscription, 'subscription', { ...row, userId }, fetchedAt, userId);
  }

  async applyInvoice(i: Stripe.Invoice, fetchedAt: Date): Promise<Upserted<BillingInvoice>> {
    const row = invoiceRow(i);
    const userId = await this.userOf(row.customerId);
    const result = await this.upsert(BillingInvoice, 'invoice', { ...row, userId }, fetchedAt, userId);
    // Payments read before their invoice: link them now.
    if (!result.stale && row.paymentIntentIds.length) {
      await this.payments.update({ paymentIntentId: In(row.paymentIntentIds) }, { invoiceId: row.id });
    }
    return result;
  }

  async applyPayment(c: Stripe.Charge, fetchedAt: Date): Promise<Upserted<BillingPayment>> {
    const row = paymentRow(c);
    const userId = await this.userOf(row.customerId);
    const invoice = row.paymentIntentId
      ? await this.invoices.findOne({ where: { paymentIntentIds: Like(`%"${row.paymentIntentId}"%`) }, select: { id: true } })
      : null;
    return this.upsert(BillingPayment, 'payment', { ...row, userId, invoiceId: invoice?.id ?? null }, fetchedAt, userId);
  }

  // ------------------------------------------------------------------ helpers

  /** The user a customer belongs to, reading the customer from Stripe if it isn't mirrored yet. */
  private async userOf(customerId: string | null): Promise<string | null> {
    if (!customerId) return null;
    const known = await this.customers.findOne({ where: { id: customerId }, select: { id: true, userId: true } });
    if (known) return known.userId;
    if (!this.client) return null;
    const fetched = await this.refreshCustomer(customerId).catch(() => null);
    return fetched?.row.userId ?? null;
  }

  /**
   * Inserts or updates one mirror row in an exclusive transaction, with the
   * row locked. Skipped when it was already written from a newer read.
   * Logs what changed (`<subject>.created`, `<subject>.changed`) after commit.
   */
  private async upsert<E extends Synced>(
    entity: EntityTarget<E>,
    subject: BillingSubject,
    row: Omit<E, 'syncedAt'>,
    fetchedAt: Date,
    userId: string | null,
  ): Promise<Upserted<E>> {
    const result = await this.exclusive.run(async (tx): Promise<Upserted<E>> => {
      const before = await tx.lock(entity, { id: row.id } as never);
      if (before && before.syncedAt.getTime() > fetchedAt.getTime()) {
        return { row: before, created: false, changes: {}, stale: true };
      }
      const next = { ...row, syncedAt: fetchedAt } as unknown as E;
      if (!before) await tx.manager.insert(entity, next as never);
      else await tx.manager.update(entity, { id: row.id } as never, next as never);
      const changes = before ? diff(pick(before, LOGGED[subject]), pick(next, LOGGED[subject])) : {};
      return { row: { ...before, ...next }, created: !before, changes, stale: false };
    });
    if (result.created) {
      await this.log.record({ event: `${subject}.created`, subject: { type: subject, id: row.id }, userId, source: STRIPE_SOURCE, details: pick(result.row, LOGGED[subject]) });
    } else if (Object.keys(result.changes).length) {
      await this.log.record({ event: `${subject}.changed`, subject: { type: subject, id: row.id }, userId, source: STRIPE_SOURCE, details: result.changes });
    }
    return result;
  }
}

function pick(row: object, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = (row as Record<string, unknown>)[k];
  return out;
}

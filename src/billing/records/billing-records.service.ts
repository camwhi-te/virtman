import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository, SelectQueryBuilder } from 'typeorm';
import { containsPattern, mapPage, paginate, type Page } from '../../common/list-query.js';
import { BillingLogService, type BillingSource } from '../billing-log.service.js';
import type { CancelSubscription, CustomerListQuery, InvoiceListQuery, PaymentListQuery, Refund, SubscriptionListQuery } from '../billing.schemas.js';
import { BillingProduct } from '../catalog/billing-product.entity.js';
import { BillingCustomer } from '../mirror/billing-customer.entity.js';
import { BillingInvoice } from '../mirror/billing-invoice.entity.js';
import { BillingPayment } from '../mirror/billing-payment.entity.js';
import { BillingSubscription } from '../mirror/billing-subscription.entity.js';
import { StripeMirrorService } from '../mirror/stripe-mirror.service.js';
import { BillingOrder } from '../orders/billing-order.entity.js';
import { LifecycleService } from '../provisioning/lifecycle.service.js';

export interface CustomerView extends Omit<BillingCustomer, 'user'> {
  userEmail: string | null;
}

export interface SubscriptionView extends BillingSubscription {
  customerEmail: string | null;
  userEmail: string | null;
  /** The store's order behind it, and that order's hostname, when it has one. */
  orderHostname: string | null;
  lines: (BillingSubscription['lines'][number] & { productName: string | null })[];
}

export interface InvoiceView extends BillingInvoice {
  userEmail: string | null;
}

export interface PaymentView extends BillingPayment {
  customerEmail: string | null;
  userEmail: string | null;
}

/**
 * The admin area's view of the Stripe mirror (customers, subscriptions,
 * invoices, payments) and what admins can do to them through virtman:
 * cancel or resume a subscription, void an invoice, refund a payment. Each
 * action is sent to Stripe under the object's mutex, and Stripe's answer is
 * written back to the mirror the same way a sync would.
 */
@Injectable()
export class BillingRecordsService {
  constructor(
    @InjectRepository(BillingCustomer) private readonly customers: Repository<BillingCustomer>,
    @InjectRepository(BillingSubscription) private readonly subscriptions: Repository<BillingSubscription>,
    @InjectRepository(BillingInvoice) private readonly invoices: Repository<BillingInvoice>,
    @InjectRepository(BillingPayment) private readonly payments: Repository<BillingPayment>,
    @InjectRepository(BillingProduct) private readonly products: Repository<BillingProduct>,
    @InjectRepository(BillingOrder) private readonly orders: Repository<BillingOrder>,
    private readonly mirror: StripeMirrorService,
    private readonly lifecycle: LifecycleService,
    private readonly log: BillingLogService,
  ) {}

  // ---------------------------------------------------------------- customers

  async listCustomers(query: CustomerListQuery): Promise<Page<CustomerView>> {
    const qb = this.customers.createQueryBuilder('c').leftJoinAndSelect('c.user', 'user');
    if (query.linked === 'yes') qb.andWhere('c.userId IS NOT NULL');
    if (query.linked === 'no') qb.andWhere('c.userId IS NULL');
    if (query.search) {
      qb.andWhere("(c.email LIKE :search ESCAPE '!' OR c.name LIKE :search ESCAPE '!' OR user.email LIKE :search ESCAPE '!' OR c.id = :exact)", {
        search: containsPattern(query.search),
        exact: query.search,
      });
    }
    const page = await paginate(qb, query, { createdAt: 'c.createdAt', email: 'c.email', name: 'c.name', balance: 'c.balance' }, 'c.id');
    return mapPage(page, customerView);
  }

  async getCustomer(id: string): Promise<CustomerView> {
    const customer = await this.customers.findOne({ where: { id }, relations: { user: true } });
    if (!customer) throw new NotFoundException('Customer not found');
    return customerView(customer);
  }

  /** Re-reads the customer and everything of theirs from Stripe. */
  async refreshCustomer(id: string): Promise<CustomerView> {
    await this.getCustomer(id);
    const stripe = this.mirror.stripe;
    await this.mirror.refreshCustomer(id);
    let at = new Date();
    for await (const s of stripe.subscriptions.list({ customer: id, status: 'all', limit: 100 })) await this.mirror.objects.run(s.id, () => this.mirror.applySubscription(s, at));
    at = new Date();
    for await (const i of stripe.invoices.list({ customer: id, limit: 100, expand: ['data.payments'] })) await this.mirror.objects.run(i.id!, () => this.mirror.applyInvoice(i, at));
    at = new Date();
    for await (const c of stripe.charges.list({ customer: id, limit: 100 })) await this.mirror.objects.run(c.id, () => this.mirror.applyPayment(c, at));
    return this.getCustomer(id);
  }

  // ------------------------------------------------------------ subscriptions

  async listSubscriptions(query: SubscriptionListQuery): Promise<Page<SubscriptionView>> {
    const qb = this.subscriptionQuery();
    if (query.status) qb.andWhere('s.status = :status', { status: query.status });
    if (query.customerId) qb.andWhere('s.customerId = :customerId', { customerId: query.customerId });
    if (query.search) {
      qb.andWhere("(c.email LIKE :search ESCAPE '!' OR s.description LIKE :search ESCAPE '!' OR s.id = :exact)", { search: containsPattern(query.search), exact: query.search });
    }
    const page = await paginate(qb, query, { createdAt: 's.createdAt', status: 's.status', amount: 's.amount', currentPeriodEnd: 's.currentPeriodEnd' }, 's.id');
    return this.subscriptionViews(page);
  }

  async getSubscription(id: string): Promise<SubscriptionView> {
    const sub = await this.subscriptionQuery().where('s.id = :id', { id }).getOne();
    if (!sub) throw new NotFoundException('Subscription not found');
    return (await this.subscriptionViews({ items: [sub], page: 1, pageSize: 1, total: 1, totalPages: 1 })).items[0];
  }

  /** `now` ends it at once (its VM is suspended, then deleted after the grace period); `period_end` lets it run out. */
  async cancelSubscription(id: string, body: CancelSubscription, source: BillingSource): Promise<SubscriptionView> {
    const before = await this.getSubscription(id);
    if (before.status === 'canceled' || before.status === 'incomplete_expired') throw new ConflictException({ message: 'It has already ended', code: 'already-ended' });
    await this.mirror.objects.run(id, async () => {
      const at = new Date();
      const sub = body.when === 'now'
        ? await this.mirror.stripe.subscriptions.cancel(id, undefined, { idempotencyKey: `cancel-${id}-${randomUUID()}` })
        : await this.mirror.stripe.subscriptions.update(id, { cancel_at_period_end: true });
      await this.mirror.applySubscription(sub, at);
    });
    await this.log.record({ event: body.when === 'now' ? 'subscription.cancelled' : 'subscription.cancel-scheduled', subject: { type: 'subscription', id }, userId: before.userId, source });
    await this.runLifecycleFor(id);
    return this.getSubscription(id);
  }

  /** Undoes a cancellation scheduled for the end of the period. */
  async resumeSubscription(id: string, source: BillingSource): Promise<SubscriptionView> {
    const before = await this.getSubscription(id);
    if (!before.cancelAtPeriodEnd && !before.cancelAt) throw new ConflictException({ message: "It isn't set to cancel", code: 'not-cancelling' });
    if (before.status === 'canceled') throw new ConflictException({ message: 'It has already ended: the customer has to order again', code: 'already-ended' });
    await this.mirror.objects.run(id, async () => {
      const at = new Date();
      await this.mirror.applySubscription(await this.mirror.stripe.subscriptions.update(id, { cancel_at_period_end: false, cancel_at: null }), at);
    });
    await this.log.record({ event: 'subscription.resumed', subject: { type: 'subscription', id }, userId: before.userId, source });
    return this.getSubscription(id);
  }

  async refreshSubscription(id: string): Promise<SubscriptionView> {
    await this.getSubscription(id);
    await this.mirror.refreshSubscription(id);
    await this.runLifecycleFor(id);
    return this.getSubscription(id);
  }

  // ----------------------------------------------------------------- invoices

  async listInvoices(query: InvoiceListQuery): Promise<Page<InvoiceView>> {
    const qb = this.invoices.createQueryBuilder('i');
    if (query.status) qb.andWhere('i.status = :status', { status: query.status });
    if (query.customerId) qb.andWhere('i.customerId = :customerId', { customerId: query.customerId });
    if (query.subscriptionId) qb.andWhere('i.subscriptionId = :subscriptionId', { subscriptionId: query.subscriptionId });
    if (query.search) {
      qb.andWhere("(i.number LIKE :search ESCAPE '!' OR i.customerEmail LIKE :search ESCAPE '!' OR i.id = :exact)", { search: containsPattern(query.search), exact: query.search });
    }
    return this.withUserEmails(await paginate(qb, query, { createdAt: 'i.createdAt', status: 'i.status', total: 'i.total', number: 'i.number' }, 'i.id'));
  }

  async getInvoice(id: string): Promise<InvoiceView> {
    const invoice = await this.invoices.findOneBy({ id });
    if (!invoice) throw new NotFoundException('Invoice not found');
    return (await this.withUserEmails({ items: [invoice], page: 1, pageSize: 1, total: 1, totalPages: 1 })).items[0];
  }

  /** Voids an open invoice: it no longer needs paying. */
  async voidInvoice(id: string, source: BillingSource): Promise<InvoiceView> {
    const before = await this.getInvoice(id);
    if (before.status !== 'open') throw new ConflictException({ message: 'Only an open invoice can be voided', code: 'not-open' });
    await this.mirror.objects.run(id, async () => {
      const at = new Date();
      await this.mirror.stripe.invoices.voidInvoice(id);
      await this.mirror.applyInvoice(await this.mirror.stripe.invoices.retrieve(id, { expand: ['payments'] }), at);
    });
    await this.log.record({ event: 'invoice.voided', subject: { type: 'invoice', id }, userId: before.userId, source, details: { number: before.number, amountDue: before.amountDue } });
    return this.getInvoice(id);
  }

  async refreshInvoice(id: string): Promise<InvoiceView> {
    await this.getInvoice(id);
    await this.mirror.refreshInvoice(id);
    return this.getInvoice(id);
  }

  // ----------------------------------------------------------------- payments

  async listPayments(query: PaymentListQuery): Promise<Page<PaymentView>> {
    const qb = this.payments.createQueryBuilder('p');
    if (query.status === 'refunded') qb.andWhere('p.amountRefunded > 0');
    else if (query.status) qb.andWhere('p.status = :status', { status: query.status });
    if (query.customerId) qb.andWhere('p.customerId = :customerId', { customerId: query.customerId });
    if (query.invoiceId) qb.andWhere('p.invoiceId = :invoiceId', { invoiceId: query.invoiceId });
    if (query.search) {
      qb.andWhere("(p.description LIKE :search ESCAPE '!' OR p.methodLast4 = :exact OR p.id = :exact OR p.customerId IN (SELECT c.id FROM billing_customers c WHERE c.email LIKE :search ESCAPE '!'))", {
        search: containsPattern(query.search),
        exact: query.search,
      });
    }
    return this.paymentViews(await paginate(qb, query, { createdAt: 'p.createdAt', status: 'p.status', amount: 'p.amount' }, 'p.id'));
  }

  async getPayment(id: string): Promise<PaymentView> {
    const payment = await this.payments.findOneBy({ id });
    if (!payment) throw new NotFoundException('Payment not found');
    return (await this.paymentViews({ items: [payment], page: 1, pageSize: 1, total: 1, totalPages: 1 })).items[0];
  }

  /**
   * Refunds a payment, all of what's left of it or `amount`. Under the
   * payment's mutex, checked against a fresh read from Stripe, with an
   * idempotency key per request: two clicks can't refund twice.
   */
  async refund(id: string, body: Refund, source: BillingSource): Promise<PaymentView> {
    const before = await this.getPayment(id);
    const refunded = await this.mirror.objects.run(id, async () => {
      const stripe = this.mirror.stripe;
      const charge = await stripe.charges.retrieve(id);
      const left = charge.amount_captured - charge.amount_refunded;
      if (charge.status !== 'succeeded' || left <= 0) throw new ConflictException({ message: 'There is nothing left of it to refund', code: 'nothing-to-refund' });
      const amount = body.amount ?? left;
      if (amount > left) throw new BadRequestException(`At most ${left} can be refunded`);
      await stripe.refunds.create({ charge: id, amount }, { idempotencyKey: `refund-${id}-${randomUUID()}` });
      const at = new Date();
      await this.mirror.applyPayment(await stripe.charges.retrieve(id), at);
      return amount;
    });
    await this.log.record({ event: 'payment.refunded', subject: { type: 'payment', id }, userId: before.userId, source, details: { amount: refunded, currency: before.currency } });
    return this.getPayment(id);
  }

  async refreshPayment(id: string): Promise<PaymentView> {
    await this.getPayment(id);
    await this.mirror.refreshPayment(id);
    return this.getPayment(id);
  }

  // ------------------------------------------------------------------ helpers

  /** Applies the lifecycle to the order behind a subscription, now rather than at the next pass. */
  private async runLifecycleFor(subscriptionId: string) {
    const order = await this.orders.findOne({ where: { subscriptionId }, select: { id: true } });
    if (order) await this.lifecycle.runOne(order.id);
  }

  private subscriptionQuery(): SelectQueryBuilder<BillingSubscription> {
    return this.subscriptions.createQueryBuilder('s').leftJoin(BillingCustomer, 'c', 'c.id = s.customerId');
  }

  private async subscriptionViews(page: Page<BillingSubscription>): Promise<Page<SubscriptionView>> {
    const customerIds = [...new Set(page.items.map((s) => s.customerId))];
    const orderIds = page.items.map((s) => s.orderId).filter((id): id is string => !!id);
    const productIds = [...new Set(page.items.flatMap((s) => s.lines.map((l) => l.productId)))];
    const [customers, orders, products] = await Promise.all([
      customerIds.length ? this.customers.find({ where: customerIds.map((id) => ({ id })), relations: { user: true } }) : [],
      orderIds.length ? this.orders.find({ where: orderIds.map((id) => ({ id })), select: { id: true, hostname: true } }) : [],
      productIds.length ? this.products.find({ where: productIds.map((id) => ({ id })), select: { id: true, name: true } }) : [],
    ]);
    return mapPage(page, (s) => {
      const customer = customers.find((c) => c.id === s.customerId);
      return {
        ...s,
        customerEmail: customer?.email ?? null,
        userEmail: customer?.user?.email ?? null,
        orderHostname: orders.find((o) => o.id === s.orderId)?.hostname ?? null,
        lines: s.lines.map((l) => ({ ...l, productName: products.find((p) => p.id === l.productId)?.name ?? null })),
      };
    });
  }

  private async withUserEmails(page: Page<BillingInvoice>): Promise<Page<InvoiceView>> {
    const userEmails = await this.userEmails(page.items.map((i) => i.customerId));
    return mapPage(page, (i) => ({ ...i, userEmail: userEmails.get(i.customerId ?? '')?.user ?? null }));
  }

  private async paymentViews(page: Page<BillingPayment>): Promise<Page<PaymentView>> {
    const emails = await this.userEmails(page.items.map((p) => p.customerId));
    return mapPage(page, (p) => ({ ...p, customerEmail: emails.get(p.customerId ?? '')?.customer ?? null, userEmail: emails.get(p.customerId ?? '')?.user ?? null }));
  }

  /** Per customer id: the customer's email and its user's. */
  private async userEmails(customerIds: (string | null)[]): Promise<Map<string, { customer: string | null; user: string | null }>> {
    const ids = [...new Set(customerIds.filter((id): id is string => !!id))];
    if (!ids.length) return new Map();
    const customers = await this.customers.find({ where: ids.map((id) => ({ id })), relations: { user: true } });
    return new Map(customers.map((c) => [c.id, { customer: c.email, user: c.user?.email ?? null }]));
  }
}

function customerView(c: BillingCustomer): CustomerView {
  const { user, ...rest } = c;
  return { ...rest, userEmail: user?.email ?? null };
}

import { randomUUID } from 'node:crypto';
import { BadGatewayException, ConflictException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import type Stripe from 'stripe';
import { In, LessThan, type Repository, type SelectQueryBuilder } from 'typeorm';
import type { Env } from '../../config/env.js';
import { containsPattern, mapPage, paginate, type Page } from '../../common/list-query.js';
import { KeyedMutex } from '../../common/keyed-mutex.js';
import { Exclusive } from '../../database/exclusive.js';
import { SecretBox } from '../../hosts/secret-box.js';
import type { PublicUser } from '../../users/user.entity.js';
import { BillingLogService, STRIPE_SOURCE, type BillingSource } from '../billing-log.service.js';
import type { CreateOrder, OrderListQuery, OwnedOrderListQuery } from '../billing.schemas.js';
import { BillingPrice } from '../catalog/billing-price.entity.js';
import { BillingProduct } from '../catalog/billing-product.entity.js';
import { OsImage, OsImageTemplate } from '../catalog/os-image.entity.js';
import { BillingCustomer } from '../mirror/billing-customer.entity.js';
import { BillingSubscription } from '../mirror/billing-subscription.entity.js';
import { META } from '../mirror/stripe-mapping.js';
import { StripeMirrorService } from '../mirror/stripe-mirror.service.js';
import { ProvisioningService } from '../provisioning/provisioning.service.js';
import { BillingOrder, type OrderAddon, type OrderSpec, type OrderStatus } from './billing-order.entity.js';

/** An order as its customer sees it: no hosts, Stripe ids or provisioning errors. */
export interface OwnedOrderView {
  id: string;
  status: OrderStatus;
  packageId: string;
  packageName: string;
  imageName: string;
  hostname: string;
  spec: OrderSpec;
  addons: { productId: string; name: string; quantity: number }[];
  amount: number;
  currency: string;
  interval: string;
  intervalCount: number;
  /** The VM's IPv4 addresses, once it has them. */
  addresses: string[];
  vmId: string | null;
  /** Where to pay, while it's waiting for payment. */
  checkoutUrl: string | null;
  subscription: { status: string; currentPeriodEnd: Date | null; cancelAtPeriodEnd: boolean } | null;
  paidAt: Date | null;
  provisionedAt: Date | null;
  suspendedAt: Date | null;
  terminateAfter: Date | null;
  terminatedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** An order as the admin area sees it: everything. */
export interface OrderView extends OwnedOrderView {
  userId: string | null;
  userEmail: string | null;
  customerId: string | null;
  checkoutSessionId: string | null;
  subscriptionId: string | null;
  hostId: string | null;
  hostName: string | null;
  vmName: string | null;
  error: string | null;
  attempts: number;
}

/** The store's checkout expires after an hour: Stripe's minimum is 30 minutes. */
const CHECKOUT_TTL_SECONDS = 60 * 60;

const SORT_COLUMNS = {
  createdAt: 'o.createdAt',
  status: 'o.status',
  hostname: 'o.hostname',
  amount: 'o.amount',
} as const;

/**
 * The store's orders: checking what was chosen, starting Stripe Checkout,
 * and following it to a paid subscription (then provisioning takes over).
 *
 * The order's own state only moves forward, and each move is a write
 * conditional on the state it moves from, made in an exclusive transaction
 * with the row locked: the worker and a customer returning from Checkout can
 * both see the payment, but only one records it.
 */
@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);
  /** Per user: making their Stripe customer, so two orders at once don't make two. */
  private readonly customerLocks = new KeyedMutex();
  private portalConfigId: Promise<string> | null = null;

  constructor(
    @InjectRepository(BillingOrder) private readonly orders: Repository<BillingOrder>,
    @InjectRepository(BillingProduct) private readonly products: Repository<BillingProduct>,
    @InjectRepository(BillingPrice) private readonly prices: Repository<BillingPrice>,
    @InjectRepository(OsImage) private readonly images: Repository<OsImage>,
    @InjectRepository(OsImageTemplate) private readonly templates: Repository<OsImageTemplate>,
    @InjectRepository(BillingCustomer) private readonly customers: Repository<BillingCustomer>,
    @InjectRepository(BillingSubscription) private readonly subscriptions: Repository<BillingSubscription>,
    private readonly mirror: StripeMirrorService,
    private readonly provisioning: ProvisioningService,
    private readonly secrets: SecretBox,
    private readonly exclusive: Exclusive,
    private readonly log: BillingLogService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  // ------------------------------------------------------------------ reading

  async list(query: OrderListQuery): Promise<Page<OrderView>> {
    const qb = this.query();
    if (query.userId) qb.andWhere('o.userId = :userId', { userId: query.userId });
    this.filter(qb, query);
    const page = await paginate(qb, query, SORT_COLUMNS, 'o.id');
    const subs = await this.subscriptionsOf(page.items);
    return mapPage(page, (o) => toView(o, subs.get(o.subscriptionId ?? '')));
  }

  async get(id: string): Promise<OrderView> {
    const order = await this.query().where('o.id = :id', { id }).getOne();
    if (!order) throw new NotFoundException('Order not found');
    return toView(order, (await this.subscriptionsOf([order])).get(order.subscriptionId ?? ''));
  }

  async listOwned(userId: string, query: OwnedOrderListQuery): Promise<Page<OwnedOrderView>> {
    const qb = this.query().where('o.userId = :userId', { userId });
    this.filter(qb, query);
    const page = await paginate(qb, query, SORT_COLUMNS, 'o.id');
    const subs = await this.subscriptionsOf(page.items);
    return mapPage(page, (o) => toOwnedView(toView(o, subs.get(o.subscriptionId ?? ''))));
  }

  /** Someone else's order is a 404, as if it didn't exist. */
  async getOwned(userId: string, id: string): Promise<OwnedOrderView> {
    if (!(await this.orders.existsBy({ id, userId }))) throw new NotFoundException('Order not found');
    return toOwnedView(await this.get(id));
  }

  /**
   * The customer's order, brought up to date first: while it's at checkout,
   * Stripe is asked whether it was paid (so the VM starts as soon as they're
   * back from Checkout, not at the next sync).
   */
  async refreshOwned(userId: string, id: string): Promise<OwnedOrderView> {
    const order = await this.orders.findOneBy({ id, userId });
    if (!order) throw new NotFoundException('Order not found');
    if (order.status === 'checkout' && order.checkoutSessionId && this.mirror.configured) {
      await this.refreshSession(order.checkoutSessionId).catch((error: unknown) =>
        this.logger.warn(`Couldn't check checkout of order ${id}: ${error instanceof Error ? error.message : String(error)}`),
      );
    }
    return this.getOwned(userId, id);
  }

  // ----------------------------------------------------------------- ordering

  /**
   * Checks the choice (an active package price, active add-ons on the same
   * billing period, an image the store sells, room on a host), records the
   * order, and starts a Stripe Checkout for it. The customer pays there.
   */
  async create(user: PublicUser, body: CreateOrder, origin: string): Promise<{ order: OwnedOrderView; checkoutUrl: string }> {
    const stripe = this.mirror.stripe;
    const price = await this.prices.findOne({ where: { id: body.priceId, active: true }, relations: { product: true } });
    const pkg = price?.product;
    if (!price || !pkg || pkg.kind !== 'package' || !pkg.active || pkg.cores === null || pkg.memoryMib === null || pkg.diskGib === null) {
      throw new UnprocessableEntityException({ message: "That package or billing period isn't available", code: 'unknown-price' });
    }
    const image = await this.images.findOneBy({ id: body.imageId, active: true });
    if (!image || !(await this.templates.existsBy({ imageId: image.id }))) {
      throw new UnprocessableEntityException({ message: "That operating system isn't available", code: 'unknown-image' });
    }

    const spec: OrderSpec = { cores: pkg.cores, memoryMib: pkg.memoryMib, diskGib: pkg.diskGib, ipv4: pkg.ipv4 ?? 1 };
    const addons: OrderAddon[] = [];
    let amount = price.unitAmount;
    const addonProducts = body.addons.length ? await this.products.findBy({ id: In(body.addons.map((a) => a.productId)), kind: 'addon', active: true }) : [];
    for (const choice of body.addons) {
      const product = addonProducts.find((p) => p.id === choice.productId);
      if (!product?.resource || !product.unitSize) throw new UnprocessableEntityException({ message: "One of the add-ons isn't available", code: 'unknown-addon' });
      if (choice.quantity > (product.maxQuantity ?? 1)) {
        throw new UnprocessableEntityException({ message: `At most ${product.maxQuantity} of ${product.name}`, code: 'addon-quantity' });
      }
      // Every line of a subscription has to bill on the same period.
      const addonPrice = await this.prices.findOneBy({ productId: product.id, active: true, interval: price.interval, intervalCount: price.intervalCount, currency: price.currency });
      if (!addonPrice) throw new UnprocessableEntityException({ message: `${product.name} isn't sold on this billing period`, code: 'addon-period' });
      const units = product.unitSize * choice.quantity;
      if (product.resource === 'ipv4') spec.ipv4 += units;
      if (product.resource === 'disk') spec.diskGib += units;
      if (product.resource === 'memory') spec.memoryMib += units;
      if (product.resource === 'cores') spec.cores += units;
      addons.push({ productId: product.id, name: product.name, priceId: addonPrice.id, quantity: choice.quantity });
      amount += addonPrice.unitAmount * choice.quantity;
    }

    // Before taking money: is there somewhere to put it?
    if (!(await this.provisioning.hasRoom({ imageId: image.id, memoryMib: spec.memoryMib, ipv4: spec.ipv4 }))) {
      throw new ConflictException({ message: "We're out of capacity for that right now: try a smaller package or another OS, or try again later", code: 'out-of-stock' });
    }

    const customer = await this.ensureCustomer(user);
    const id = randomUUID();
    const now = new Date();
    await this.orders.insert({
      id,
      userId: user.id,
      status: 'checkout',
      packageId: pkg.id,
      packageName: pkg.name,
      priceId: price.id,
      addons,
      spec,
      imageId: image.id,
      imageName: image.name,
      hostname: body.hostname,
      access: { sshKeys: body.sshKeys, sealedPassword: body.password ? this.secrets.seal(body.password, id) : null },
      amount,
      currency: price.currency,
      interval: price.interval,
      intervalCount: price.intervalCount,
      customerId: customer,
      checkoutSessionId: null,
      checkoutUrl: null,
      checkoutExpiresAt: null,
      subscriptionId: null,
      hostId: null,
      addresses: [],
      vmId: null,
      error: null,
      attempts: 0,
      paidAt: null,
      provisionedAt: null,
      suspendedAt: null,
      terminateAfter: null,
      terminatedAt: null,
      createdAt: now,
      updatedAt: now,
    });

    let session: Stripe.Checkout.Session;
    try {
      const metadata = { [META.orderId]: id, [META.userId]: user.id };
      session = await stripe.checkout.sessions.create(
        {
          mode: 'subscription',
          customer,
          client_reference_id: id,
          line_items: [{ price: price.id, quantity: 1 }, ...addons.map((a) => ({ price: a.priceId, quantity: a.quantity }))],
          metadata,
          subscription_data: { metadata, description: `${pkg.name}: ${body.hostname}` },
          success_url: `${origin}/orders/${id}?checkout=done`,
          cancel_url: `${origin}/orders/${id}?checkout=cancelled`,
          expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_TTL_SECONDS,
        },
        { idempotencyKey: `checkout-${id}` },
      );
    } catch (error) {
      await this.orders.update({ id, status: 'checkout' }, { status: 'expired', error: 'Checkout could not be started', updatedAt: new Date() });
      this.logger.error(`Stripe refused the checkout for order ${id}`, error as Error);
      throw new BadGatewayException({ message: "Couldn't start the payment: try again in a moment", code: 'checkout-failed' });
    }
    await this.orders.update(
      { id, status: 'checkout' },
      { checkoutSessionId: session.id, checkoutUrl: session.url, checkoutExpiresAt: new Date(session.expires_at * 1000), updatedAt: new Date() },
    );
    await this.log.record({
      event: 'order.created',
      subject: { type: 'order', id },
      userId: user.id,
      source: { actor: { id: user.id, email: user.email }, via: 'client' },
      details: { package: pkg.name, priceId: price.id, image: image.name, hostname: body.hostname, addons, spec, amount, checkoutSessionId: session.id },
    });
    return { order: await this.getOwned(user.id, id), checkoutUrl: session.url! };
  }

  /** Gives up on an order still at checkout: the Checkout is expired on Stripe so it can't be paid later. */
  async abandon(userId: string | null, id: string, source: BillingSource): Promise<OwnedOrderView> {
    const order = await this.orders.findOneBy(userId ? { id, userId } : { id });
    if (!order) throw new NotFoundException('Order not found');
    if (order.status !== 'checkout') throw new ConflictException({ message: "Only an order waiting for payment can be cancelled here", code: 'not-at-checkout' });
    if (order.checkoutSessionId) {
      const sessionId = order.checkoutSessionId;
      await this.mirror.objects.run(sessionId, async () => {
        try {
          await this.mirror.stripe.checkout.sessions.expire(sessionId);
        } catch (error) {
          // Already completed or expired: the refresh below records which.
          this.logger.warn(`Couldn't expire checkout ${sessionId}: ${error instanceof Error ? error.message : String(error)}`);
        }
      });
      await this.refreshSession(sessionId);
    } else {
      await this.transition(id, 'checkout', { status: 'expired' });
    }
    const after = await this.get(id);
    if (after.status === 'expired') await this.log.record({ event: 'order.abandoned', subject: { type: 'order', id }, userId: order.userId, source });
    return toOwnedView(after);
  }

  /**
   * Reads a Checkout session from Stripe and moves its order on: paid →
   * `paid` (with its subscription, mirrored at once), expired → `expired`.
   */
  async refreshSession(sessionId: string): Promise<void> {
    const session = await this.mirror.objects.run(sessionId, () => this.mirror.stripe.checkout.sessions.retrieve(sessionId));
    await this.applySession(session);
  }

  async applySession(session: Stripe.Checkout.Session): Promise<void> {
    const orderId = session.client_reference_id ?? session.metadata?.[META.orderId];
    if (!orderId) return; // Not one of the store's.
    const subscriptionId = typeof session.subscription === 'string' ? session.subscription : (session.subscription?.id ?? null);

    if (session.status === 'complete' && subscriptionId && (session.payment_status === 'paid' || session.payment_status === 'no_payment_required')) {
      // The subscription first: provisioning checks it's paying before it starts.
      await this.mirror.refreshSubscription(subscriptionId);
      const moved = await this.transition(orderId, 'checkout', {
        status: 'paid',
        subscriptionId,
        customerId: typeof session.customer === 'string' ? session.customer : (session.customer?.id ?? null),
        paidAt: new Date(),
        checkoutUrl: null,
      }, session.id);
      if (moved) {
        await this.log.record({ event: 'order.paid', subject: { type: 'order', id: orderId }, userId: moved.userId, source: STRIPE_SOURCE, details: { subscriptionId, amountTotal: session.amount_total } });
        void this.provisioning.kick();
      }
    } else if (session.status === 'expired') {
      const moved = await this.transition(orderId, 'checkout', { status: 'expired', checkoutUrl: null }, session.id);
      if (moved) await this.log.record({ event: 'order.expired', subject: { type: 'order', id: orderId }, userId: moved.userId, source: STRIPE_SOURCE });
    }
  }

  /** Orders whose checkout should have ended by now: asked about again, in case an event was missed. */
  async checkStaleCheckouts(): Promise<void> {
    const stale = await this.orders.find({ where: { status: 'checkout', checkoutExpiresAt: LessThan(new Date()) }, select: { id: true, checkoutSessionId: true } });
    for (const order of stale) {
      if (order.checkoutSessionId) await this.refreshSession(order.checkoutSessionId).catch(() => undefined);
      else await this.transition(order.id, 'checkout', { status: 'expired' });
    }
  }

  /**
   * A Stripe Customer Portal session for the user: invoices, payments, cards
   * and cancelling. Makes their Stripe customer if they have none yet.
   */
  async portal(user: PublicUser, origin: string): Promise<{ url: string }> {
    const customer = await this.ensureCustomer(user);
    const session = await this.mirror.stripe.billingPortal.sessions.create({
      customer,
      return_url: `${origin}/billing`,
      configuration: await this.portalConfiguration(),
    });
    await this.log.record({ event: 'customer.portal-opened', subject: { type: 'customer', id: customer }, userId: user.id, source: { actor: { id: user.id, email: user.email }, via: 'client' } });
    return { url: session.url };
  }

  // ------------------------------------------------------------------ helpers

  /**
   * The user's Stripe customer, made (once) if they have none: per-user
   * mutex here, plus an idempotency key, plus a search on Stripe first in
   * case the mirror lost it.
   */
  ensureCustomer(user: PublicUser): Promise<string> {
    return this.customerLocks.run(user.id, async () => {
      const known = await this.customers.findOne({ where: { userId: user.id, deleted: false }, order: { createdAt: 'ASC' } });
      if (known) return known.id;
      const stripe = this.mirror.stripe;
      const at = new Date();
      let customer: Stripe.Customer | undefined;
      try {
        customer = (await stripe.customers.search({ query: `metadata['${META.userId}']:'${user.id}'`, limit: 1 })).data[0];
      } catch {
        // Search isn't available everywhere: make one.
      }
      customer ??= await stripe.customers.create(
        { email: user.email, metadata: { [META.userId]: user.id } },
        { idempotencyKey: `customer-${user.id}` },
      );
      await this.mirror.objects.run(customer.id, () => this.mirror.applyCustomer(customer, at));
      return customer.id;
    });
  }

  /**
   * Moves an order from `from` to the changes' status, only if it's still
   * at `from` (and, when given, still on that checkout): locked, so exactly
   * one caller moves it. Returns the order as it was, or null if it had moved on.
   */
  private transition(id: string, from: OrderStatus, changes: Partial<BillingOrder>, sessionId?: string): Promise<BillingOrder | null> {
    return this.exclusive.run(async (tx) => {
      const order = await tx.lock(BillingOrder, { id });
      if (!order || order.status !== from) return null;
      if (sessionId && order.checkoutSessionId && order.checkoutSessionId !== sessionId) return null;
      await tx.manager.update(BillingOrder, { id }, { ...changes, updatedAt: new Date() });
      return order;
    });
  }

  /** virtman's own Customer Portal configuration: invoices, cards, cancel at period end. Made once, then found by its metadata. */
  private portalConfiguration(): Promise<string> {
    this.portalConfigId ??= (async () => {
      const stripe = this.mirror.stripe;
      for await (const config of stripe.billingPortal.configurations.list({ active: true, limit: 100 })) {
        if (config.metadata?.virtman === '1') return config.id;
      }
      const created = await stripe.billingPortal.configurations.create(
        {
          metadata: { virtman: '1' },
          features: {
            invoice_history: { enabled: true },
            payment_method_update: { enabled: true },
            customer_update: { enabled: true, allowed_updates: ['email', 'address', 'name', 'tax_id'] },
            subscription_cancel: { enabled: true, mode: 'at_period_end', cancellation_reason: { enabled: true, options: ['too_expensive', 'unused', 'switched_service', 'other'] } },
          },
        },
        { idempotencyKey: 'virtman-portal-configuration-v1' },
      );
      return created.id;
    })().catch((error: unknown) => {
      this.portalConfigId = null;
      throw error;
    });
    return this.portalConfigId;
  }

  private query(): SelectQueryBuilder<BillingOrder> {
    return this.orders
      .createQueryBuilder('o')
      .leftJoinAndSelect('o.user', 'user')
      .leftJoinAndSelect('o.vm', 'vm')
      .leftJoinAndSelect('vm.host', 'host');
  }

  private filter(qb: SelectQueryBuilder<BillingOrder>, query: { status?: OrderStatus; search?: string }) {
    if (query.status) qb.andWhere('o.status = :status', { status: query.status });
    if (query.search) {
      qb.andWhere("(o.hostname LIKE :search ESCAPE '!' OR o.packageName LIKE :search ESCAPE '!' OR user.email LIKE :search ESCAPE '!' OR o.id = :exact)", {
        search: containsPattern(query.search),
        exact: query.search,
      });
    }
  }

  private async subscriptionsOf(orders: BillingOrder[]): Promise<Map<string, BillingSubscription>> {
    const ids = orders.map((o) => o.subscriptionId).filter((id): id is string => !!id);
    if (!ids.length) return new Map();
    return new Map((await this.subscriptions.findBy({ id: In(ids) })).map((s) => [s.id, s]));
  }
}

function toView(o: BillingOrder, sub: BillingSubscription | undefined): OrderView {
  return {
    id: o.id,
    status: o.status,
    packageId: o.packageId,
    packageName: o.packageName,
    imageName: o.imageName,
    hostname: o.hostname,
    spec: o.spec,
    addons: o.addons.map(({ productId, name, quantity }) => ({ productId, name, quantity })),
    amount: o.amount,
    currency: o.currency,
    interval: o.interval,
    intervalCount: o.intervalCount,
    addresses: o.addresses,
    vmId: o.vmId,
    checkoutUrl: o.status === 'checkout' ? o.checkoutUrl : null,
    subscription: sub ? { status: sub.status, currentPeriodEnd: sub.currentPeriodEnd, cancelAtPeriodEnd: sub.cancelAtPeriodEnd } : null,
    paidAt: o.paidAt,
    provisionedAt: o.provisionedAt,
    suspendedAt: o.suspendedAt,
    terminateAfter: o.terminateAfter,
    terminatedAt: o.terminatedAt,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
    userId: o.userId,
    userEmail: o.user?.email ?? null,
    customerId: o.customerId,
    checkoutSessionId: o.checkoutSessionId,
    subscriptionId: o.subscriptionId,
    hostId: o.hostId,
    hostName: o.vm?.host?.name ?? null,
    vmName: o.vm?.name ?? null,
    error: o.error,
    attempts: o.attempts,
  };
}

function toOwnedView(o: OrderView): OwnedOrderView {
  const {
    userId: _u, userEmail: _ue, customerId: _c, checkoutSessionId: _cs, subscriptionId: _s,
    hostId: _h, hostName: _hn, vmName: _vn, error: _e, attempts: _a, ...owned
  } = o;
  return owned;
}

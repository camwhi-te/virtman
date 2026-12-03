import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import { logListQuerySchema, type LogListQuery } from '../../common/log-list-query.js';
import type { Env } from '../../config/env.js';
import { BillingLogService, type BillingSource } from '../../billing/billing-log.service.js';
import {
  cancelSubscriptionSchema,
  createAddonSchema,
  createImageSchema,
  createPackageSchema,
  customerIdSchema,
  customerListQuerySchema,
  imageIdSchema,
  invoiceIdSchema,
  invoiceListQuerySchema,
  newPriceSchema,
  orderIdSchema,
  orderListQuerySchema,
  paymentIdSchema,
  paymentListQuerySchema,
  priceIdSchema,
  productIdSchema,
  productListQuerySchema,
  refundSchema,
  subscriptionIdSchema,
  subscriptionListQuerySchema,
  updateImageSchema,
  updatePriceSchema,
  updateProductSchema,
  type CancelSubscription,
  type CreateAddon,
  type CreateImage,
  type CreatePackage,
  type CustomerListQuery,
  type InvoiceListQuery,
  type NewPrice,
  type OrderListQuery,
  type PaymentListQuery,
  type Refund,
  type SubscriptionListQuery,
  type UpdateImage,
  type UpdateProduct,
} from '../../billing/billing.schemas.js';
import { CatalogService } from '../../billing/catalog/catalog.service.js';
import { OsImagesService } from '../../billing/catalog/os-images.service.js';
import { StripeSyncService } from '../../billing/mirror/stripe-sync.service.js';
import { OrdersService } from '../../billing/orders/orders.service.js';
import { LifecycleService } from '../../billing/provisioning/lifecycle.service.js';
import { ProvisioningService } from '../../billing/provisioning/provisioning.service.js';
import { BillingRecordsService } from '../../billing/records/billing-records.service.js';
import { StripeService } from '../../billing/stripe.service.js';
import type { PublicUser } from '../../users/user.entity.js';
import { AdminPolicy } from '../admin.policy.js';

const adminSource = (user: PublicUser): BillingSource => ({ actor: { id: user.id, email: user.email }, via: 'admin' });
const product = { schema: productIdSchema };
const price = { schema: priceIdSchema };
const image = { schema: imageIdSchema };
const customer = { schema: customerIdSchema };
const subscription = { schema: subscriptionIdSchema };
const invoice = { schema: invoiceIdSchema };
const payment = { schema: paymentIdSchema };
const order = { schema: orderIdSchema };

/**
 * Billing for admins: the Stripe connection and sync, the catalog (packages,
 * add-ons, prices, OS images), the mirror of Stripe (customers,
 * subscriptions, invoices, payments) with what admins can do to it, and the
 * store's orders. Changes go to Stripe first; the mirror is written from
 * Stripe's answer. Stripe being unreachable is a 502, unset a 503.
 */
@Can(AdminPolicy, 'administer')
@Controller('admin/billing')
export class AdminBillingController {
  constructor(
    private readonly stripe: StripeService,
    private readonly sync: StripeSyncService,
    private readonly catalog: CatalogService,
    private readonly images: OsImagesService,
    private readonly records: BillingRecordsService,
    private readonly orders: OrdersService,
    private readonly provisioning: ProvisioningService,
    private readonly lifecycle: LifecycleService,
    private readonly log: BillingLogService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  // ------------------------------------------------------------ connection & sync

  /** "Test": one call to Stripe with STRIPE_SECRET_KEY. A failure is `ok: false` in a 200, not an error. */
  @Post('stripe/test')
  @HttpCode(200)
  testStripe() {
    return this.stripe.testConnection();
  }

  /** Where the sync is, and the billing settings from .env. */
  @Get('sync')
  async syncStatus() {
    return {
      ...(await this.sync.status()),
      currency: this.config.get('BILLING_CURRENCY', { infer: true }),
      intervalSeconds: this.config.get('BILLING_SYNC_INTERVAL_SECONDS', { infer: true }),
      reconcileMinutes: this.config.get('BILLING_RECONCILE_MINUTES', { infer: true }),
      terminateAfterDays: this.config.get('BILLING_TERMINATE_AFTER_DAYS', { infer: true }),
    };
  }

  /** "Sync now": re-reads everything from Stripe, then provisions and applies the lifecycle. */
  @Post('sync')
  @HttpCode(200)
  async syncNow(@CurrentUser() user: PublicUser) {
    const counts = await this.sync.reconcile(adminSource(user));
    void this.provisioning.kick();
    const lifecycle = await this.lifecycle.run();
    return { counts, lifecycle, status: await this.sync.status() };
  }

  /** `log_billing` for one subject: `?subjectType=order&subjectId=…` plus the usual log query. */
  @Get('log')
  history(
    @Query({ schema: logListQuerySchema.extend({ subjectType: z.enum(['product', 'price', 'image', 'customer', 'subscription', 'invoice', 'payment', 'order']), subjectId: z.string().trim().min(1).max(64) }) })
    query: LogListQuery & { subjectType: 'order'; subjectId: string },
  ) {
    return this.log.list({ type: query.subjectType, id: query.subjectId }, query);
  }

  // ------------------------------------------------------------------ catalog

  /** `?kind=package|addon`, archived ones too. */
  @Get('products')
  async products(@Query({ schema: productListQuerySchema }) query: { kind?: 'package' | 'addon' }) {
    return { currency: this.catalog.currency, products: await this.catalog.list(query.kind) };
  }

  @Get('products/:id')
  async product(@Param('id', product) id: string) {
    return { product: await this.catalog.get(id) };
  }

  @Post('packages')
  async createPackage(@Body({ schema: createPackageSchema }) body: CreatePackage, @CurrentUser() user: PublicUser) {
    return { product: await this.catalog.createPackage(body, adminSource(user)) };
  }

  @Post('addons')
  async createAddon(@Body({ schema: createAddonSchema }) body: CreateAddon, @CurrentUser() user: PublicUser) {
    return { product: await this.catalog.createAddon(body, adminSource(user)) };
  }

  /** Name, description, specs, order in the store, or `active: false` to archive it. */
  @Patch('products/:id')
  async updateProduct(@Param('id', product) id: string, @Body({ schema: updateProductSchema }) body: UpdateProduct, @CurrentUser() user: PublicUser) {
    return { product: await this.catalog.update(id, body, adminSource(user)) };
  }

  @Post('products/:id/refresh')
  @HttpCode(200)
  async refreshProduct(@Param('id', product) id: string) {
    return { product: await this.catalog.refresh(id) };
  }

  @Post('products/:id/prices')
  async addPrice(@Param('id', product) id: string, @Body({ schema: newPriceSchema }) body: NewPrice, @CurrentUser() user: PublicUser) {
    return { product: await this.catalog.addPrice(id, body, adminSource(user)) };
  }

  /** `{ active: false }` archives a price; subscriptions on it keep it. */
  @Patch('products/:id/prices/:priceId')
  async updatePrice(@Param('id', product) id: string, @Param('priceId', price) priceId: string, @Body({ schema: updatePriceSchema }) body: { active: boolean }, @CurrentUser() user: PublicUser) {
    return { product: await this.catalog.setPriceActive(id, priceId, body.active, adminSource(user)) };
  }

  // ---------------------------------------------------------------- OS images

  @Get('images')
  async listImages() {
    return { images: await this.images.list() };
  }

  @Get('images/:id')
  async getImage(@Param('id', image) id: string) {
    return { image: await this.images.get(id) };
  }

  @Post('images')
  async createImage(@Body({ schema: createImageSchema }) body: CreateImage, @CurrentUser() user: PublicUser) {
    return { image: await this.images.create(body, adminSource(user)) };
  }

  @Patch('images/:id')
  async updateImage(@Param('id', image) id: string, @Body({ schema: updateImageSchema }) body: UpdateImage, @CurrentUser() user: PublicUser) {
    return { image: await this.images.update(id, body, adminSource(user)) };
  }

  @Delete('images/:id')
  @HttpCode(204)
  async deleteImage(@Param('id', image) id: string, @CurrentUser() user: PublicUser) {
    await this.images.delete(id, adminSource(user));
  }

  // ---------------------------------------------------------------- customers

  /** `?page&pageSize&sort=createdAt|email|name|balance&order&search&linked=yes|no` */
  @Get('customers')
  customers(@Query({ schema: customerListQuerySchema }) query: CustomerListQuery) {
    return this.records.listCustomers(query);
  }

  @Get('customers/:id')
  async customer(@Param('id', customer) id: string) {
    return { customer: await this.records.getCustomer(id) };
  }

  /** Re-reads the customer and their subscriptions, invoices and payments from Stripe. */
  @Post('customers/:id/refresh')
  @HttpCode(200)
  async refreshCustomer(@Param('id', customer) id: string) {
    return { customer: await this.records.refreshCustomer(id) };
  }

  // ------------------------------------------------------------ subscriptions

  /** `?page&pageSize&sort=createdAt|status|amount|currentPeriodEnd&order&search&status&customerId` */
  @Get('subscriptions')
  subscriptions(@Query({ schema: subscriptionListQuerySchema }) query: SubscriptionListQuery) {
    return this.records.listSubscriptions(query);
  }

  @Get('subscriptions/:id')
  async subscription(@Param('id', subscription) id: string) {
    return { subscription: await this.records.getSubscription(id) };
  }

  /** `{ when: now|period_end }` */
  @Post('subscriptions/:id/cancel')
  @HttpCode(200)
  async cancelSubscription(@Param('id', subscription) id: string, @Body({ schema: cancelSubscriptionSchema }) body: CancelSubscription, @CurrentUser() user: PublicUser) {
    return { subscription: await this.records.cancelSubscription(id, body, adminSource(user)) };
  }

  @Post('subscriptions/:id/resume')
  @HttpCode(200)
  async resumeSubscription(@Param('id', subscription) id: string, @CurrentUser() user: PublicUser) {
    return { subscription: await this.records.resumeSubscription(id, adminSource(user)) };
  }

  @Post('subscriptions/:id/refresh')
  @HttpCode(200)
  async refreshSubscription(@Param('id', subscription) id: string) {
    return { subscription: await this.records.refreshSubscription(id) };
  }

  // ----------------------------------------------------------------- invoices

  /** `?page&pageSize&sort=createdAt|status|total|number&order&search&status&customerId&subscriptionId` */
  @Get('invoices')
  invoices(@Query({ schema: invoiceListQuerySchema }) query: InvoiceListQuery) {
    return this.records.listInvoices(query);
  }

  @Get('invoices/:id')
  async invoice(@Param('id', invoice) id: string) {
    return { invoice: await this.records.getInvoice(id) };
  }

  @Post('invoices/:id/void')
  @HttpCode(200)
  async voidInvoice(@Param('id', invoice) id: string, @CurrentUser() user: PublicUser) {
    return { invoice: await this.records.voidInvoice(id, adminSource(user)) };
  }

  @Post('invoices/:id/refresh')
  @HttpCode(200)
  async refreshInvoice(@Param('id', invoice) id: string) {
    return { invoice: await this.records.refreshInvoice(id) };
  }

  // ----------------------------------------------------------------- payments

  /** `?page&pageSize&sort=createdAt|status|amount&order&search&status=succeeded|pending|failed|refunded&customerId&invoiceId` */
  @Get('payments')
  payments(@Query({ schema: paymentListQuerySchema }) query: PaymentListQuery) {
    return this.records.listPayments(query);
  }

  @Get('payments/:id')
  async payment(@Param('id', payment) id: string) {
    return { payment: await this.records.getPayment(id) };
  }

  /** `{ amount? }`: absent refunds what's left. */
  @Post('payments/:id/refund')
  @HttpCode(200)
  async refund(@Param('id', payment) id: string, @Body({ schema: refundSchema }) body: Refund, @CurrentUser() user: PublicUser) {
    return { payment: await this.records.refund(id, body, adminSource(user)) };
  }

  @Post('payments/:id/refresh')
  @HttpCode(200)
  async refreshPayment(@Param('id', payment) id: string) {
    return { payment: await this.records.refreshPayment(id) };
  }

  // ------------------------------------------------------------------- orders

  /** `?page&pageSize&sort=createdAt|status|hostname|amount&order&search&status&userId` */
  @Get('orders')
  listOrders(@Query({ schema: orderListQuerySchema }) query: OrderListQuery) {
    return this.orders.list(query);
  }

  @Get('orders/:id')
  async getOrder(@Param('id', order) id: string) {
    return { order: await this.orders.get(id) };
  }

  /** Puts a failed order back in the provisioning queue. */
  @Post('orders/:id/retry')
  @HttpCode(200)
  async retryOrder(@Param('id', order) id: string, @CurrentUser() user: PublicUser) {
    const retried = await this.provisioning.retry(id, adminSource(user));
    return { retried, order: await this.orders.get(id) };
  }

  /** Cancels an order still waiting for payment. */
  @Post('orders/:id/cancel')
  @HttpCode(200)
  async cancelOrder(@Param('id', order) id: string, @CurrentUser() user: PublicUser) {
    await this.orders.abandon(null, id, adminSource(user));
    return { order: await this.orders.get(id) };
  }
}

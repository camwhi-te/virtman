import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { Env } from '../../config/env.js';
import type { PublicUser } from '../../users/user.entity.js';
import type { BillingSource } from '../billing-log.service.js';
import { createOrderSchema, orderIdSchema, ownedOrderListQuerySchema, type CreateOrder, type OwnedOrderListQuery } from '../billing.schemas.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { OsImagesService } from '../catalog/os-images.service.js';
import { OrdersService } from '../orders/orders.service.js';

const idParam = { schema: orderIdSchema };
const clientSource = (user: PublicUser): BillingSource => ({ actor: { id: user.id, email: user.email }, via: 'client' });

/** Where Stripe sends customers back to: APP_URL, else this request's own origin. */
export function originOf(req: Request, config: ConfigService<Env, true>): string {
  return config.get('APP_URL', { infer: true }) ?? `${req.protocol}://${req.get('host')}`;
}

/**
 * The client area's store and billing: every signed-in user, and only their
 * own orders (anyone else's is a 404). Invoices, payments, cards and
 * cancelling live in Stripe's Customer Portal (`POST /billing/portal`).
 */
@Can.Anyone()
@Controller()
export class StoreController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly images: OsImagesService,
    private readonly orders: OrdersService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Packages, add-ons (each with its prices) and operating systems the store sells now. */
  @Get('store/catalog')
  async storeCatalog() {
    const [catalog, images] = await Promise.all([this.catalog.storeCatalog(), this.images.listForStore()]);
    return { ...catalog, images };
  }

  /** Starts an order: answers with the Stripe Checkout URL to send the customer to. */
  @Post('orders')
  create(@Body({ schema: createOrderSchema }) body: CreateOrder, @CurrentUser() user: PublicUser, @Req() req: Request) {
    return this.orders.create(user, body, originOf(req, this.config));
  }

  /** `?page&pageSize&sort=createdAt|status|hostname|amount&order&search&status` */
  @Get('orders')
  list(@Query({ schema: ownedOrderListQuerySchema }) query: OwnedOrderListQuery, @CurrentUser() user: PublicUser) {
    return this.orders.listOwned(user.id, query);
  }

  /** The order, checked with Stripe first while it's waiting for payment. */
  @Get('orders/:id')
  async get(@Param('id', idParam) id: string, @CurrentUser() user: PublicUser) {
    return { order: await this.orders.refreshOwned(user.id, id) };
  }

  /** Gives up on an order that hasn't been paid. */
  @Post('orders/:id/cancel')
  @HttpCode(200)
  async cancel(@Param('id', idParam) id: string, @CurrentUser() user: PublicUser) {
    return { order: await this.orders.abandon(user.id, id, clientSource(user)) };
  }

  /** A one-time link to Stripe's Customer Portal for the signed-in user. */
  @Post('billing/portal')
  @HttpCode(200)
  portal(@CurrentUser() user: PublicUser, @Req() req: Request) {
    return this.orders.portal(user, originOf(req, this.config));
  }
}

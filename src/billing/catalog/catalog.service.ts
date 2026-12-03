import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import type Stripe from 'stripe';
import type { Repository } from 'typeorm';
import type { Env } from '../../config/env.js';
import { BillingLogService, type BillingSource } from '../billing-log.service.js';
import type { CreateAddon, CreatePackage, NewPrice, UpdateProduct } from '../billing.schemas.js';
import { StripeMirrorService } from '../mirror/stripe-mirror.service.js';
import { productMetadata } from '../mirror/stripe-mapping.js';
import { BillingPrice } from './billing-price.entity.js';
import { BillingProduct, type ProductKind } from './billing-product.entity.js';

/** A product with its prices, as the admin catalog shows it. */
export interface ProductView extends Omit<BillingProduct, 'syncedAt'> {
  prices: PriceView[];
}

export type PriceView = Omit<BillingPrice, 'product' | 'syncedAt' | 'productId' | 'livemode'>;

/** A product as the store shows it: active prices only, nothing about Stripe. */
export interface StoreProduct {
  id: string;
  kind: ProductKind;
  name: string;
  description: string | null;
  cores: number | null;
  memoryMib: number | null;
  diskGib: number | null;
  ipv4: number | null;
  resource: BillingProduct['resource'];
  unitSize: number | null;
  maxQuantity: number | null;
  prices: Pick<BillingPrice, 'id' | 'unitAmount' | 'currency' | 'interval' | 'intervalCount'>[];
}

/**
 * Packages and add-ons: Stripe Products and Prices virtman made. Every change
 * goes to Stripe first; the mirror is written from Stripe's answer, the same
 * way the sync writes it, so the two never disagree about what Stripe holds.
 * Products can't be deleted once sold: they're archived (active: false).
 * Prices can't change amount: add a new one and archive the old.
 */
@Injectable()
export class CatalogService {
  constructor(
    @InjectRepository(BillingProduct) private readonly products: Repository<BillingProduct>,
    @InjectRepository(BillingPrice) private readonly prices: Repository<BillingPrice>,
    private readonly mirror: StripeMirrorService,
    private readonly log: BillingLogService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  get currency(): string {
    return this.config.get('BILLING_CURRENCY', { infer: true });
  }

  /** Every package or add-on (or both), archived ones too, in store order. */
  async list(kind?: ProductKind): Promise<ProductView[]> {
    const products = await this.products.find({ where: kind ? { kind } : {}, order: { sortOrder: 'ASC', name: 'ASC' } });
    const prices = await this.prices.find({ order: { interval: 'ASC', intervalCount: 'ASC', unitAmount: 'ASC' } });
    return products.map((p) => toView(p, prices.filter((x) => x.productId === p.id)));
  }

  /**
   * What the store sells: active packages and add-ons with their active
   * prices in the billing currency (a product with none isn't listed).
   */
  async storeCatalog(): Promise<{ currency: string; packages: StoreProduct[]; addons: StoreProduct[] }> {
    const products = await this.products.find({ where: { active: true }, order: { sortOrder: 'ASC', name: 'ASC' } });
    const prices = await this.prices.find({ where: { active: true, currency: this.currency }, order: { interval: 'ASC', intervalCount: 'ASC' } });
    const listed = products
      .map((p) => ({
        id: p.id,
        kind: p.kind,
        name: p.name,
        description: p.description,
        cores: p.cores,
        memoryMib: p.memoryMib,
        diskGib: p.diskGib,
        ipv4: p.ipv4,
        resource: p.resource,
        unitSize: p.unitSize,
        maxQuantity: p.maxQuantity,
        prices: prices.filter((x) => x.productId === p.id).map(({ id, unitAmount, currency, interval, intervalCount }) => ({ id, unitAmount, currency, interval, intervalCount })),
      }))
      .filter((p) => p.prices.length && (p.kind === 'addon' ? p.resource && p.unitSize : p.cores && p.memoryMib && p.diskGib));
    return { currency: this.currency, packages: listed.filter((p) => p.kind === 'package'), addons: listed.filter((p) => p.kind === 'addon') };
  }

  async get(id: string): Promise<ProductView> {
    const product = await this.products.findOneBy({ id });
    if (!product) throw new NotFoundException('Product not found');
    return toView(product, await this.prices.find({ where: { productId: id }, order: { createdAt: 'ASC' } }));
  }

  createPackage(body: CreatePackage, source: BillingSource): Promise<ProductView> {
    const { prices, name, description, active, ...spec } = body;
    return this.create({ kind: 'package', resource: null, unitSize: null, maxQuantity: null, ...spec }, { name, description, active }, prices, source);
  }

  createAddon(body: CreateAddon, source: BillingSource): Promise<ProductView> {
    const { prices, name, description, active, ...spec } = body;
    return this.create({ kind: 'addon', cores: null, memoryMib: null, diskGib: null, ipv4: null, ...spec }, { name, description, active }, prices, source);
  }

  async update(id: string, body: UpdateProduct, source: BillingSource): Promise<ProductView> {
    // Read inside the product's mutex: two edits at once each start from the
    // other's result, rather than both from the same row (losing one's fields).
    const updated = await this.mirror.objects.run(id, async () => {
      const before = await this.get(id);
      const isPackage = before.kind === 'package';
      const wrongKind = isPackage ? (['unitSize', 'maxQuantity'] as const) : (['cores', 'memoryMib', 'diskGib', 'ipv4'] as const);
      const misplaced = wrongKind.filter((k) => body[k] !== undefined);
      if (misplaced.length) throw new BadRequestException(`${misplaced.join(', ')} ${misplaced.length === 1 ? "isn't" : "aren't"} part of ${isPackage ? 'a package' : 'an add-on'}`);
      const next = { ...before, ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) };
      const at = new Date();
      const product = await this.mirror.stripe.products.update(id, {
        name: next.name,
        // '' clears it on Stripe.
        description: next.description ?? '',
        active: next.active,
        metadata: productMetadata(next),
      });
      return this.mirror.applyProduct(product, at);
    });
    await this.log.record({ event: 'product.updated', subject: { type: 'product', id }, source, details: updated?.changes ?? {} });
    return this.get(id);
  }

  /** A new price for a product: a new billing period, or a new amount for one (archive the old one after). */
  async addPrice(productId: string, body: NewPrice, source: BillingSource): Promise<ProductView> {
    await this.get(productId);
    const price = await this.createPrice(productId, body);
    await this.log.record({ event: 'price.created', subject: { type: 'price', id: price.id }, source, details: { productId, ...body, currency: this.currency } });
    return this.get(productId);
  }

  /** Archives (or brings back) a price. Subscriptions on an archived price keep it; new orders can't choose it. */
  async setPriceActive(productId: string, priceId: string, active: boolean, source: BillingSource): Promise<ProductView> {
    const price = await this.prices.findOneBy({ id: priceId, productId });
    if (!price) throw new NotFoundException('Price not found');
    await this.mirror.objects.run(priceId, async () => {
      const at = new Date();
      await this.mirror.applyPrice(await this.mirror.stripe.prices.update(priceId, { active }), at);
    });
    await this.log.record({ event: active ? 'price.restored' : 'price.archived', subject: { type: 'price', id: priceId }, source, details: { productId } });
    return this.get(productId);
  }

  /** Re-reads one product and its prices from Stripe. */
  async refresh(id: string): Promise<ProductView> {
    await this.get(id);
    await this.mirror.refreshProduct(id);
    const at = new Date();
    for await (const price of this.mirror.stripe.prices.list({ product: id, limit: 100 })) {
      await this.mirror.objects.run(price.id, () => this.mirror.applyPrice(price, at));
    }
    return this.get(id);
  }

  private async create(
    spec: Pick<BillingProduct, 'kind' | 'sortOrder' | 'cores' | 'memoryMib' | 'diskGib' | 'ipv4' | 'resource' | 'unitSize' | 'maxQuantity'>,
    fields: { name: string; description: string | null; active: boolean },
    prices: NewPrice[],
    source: BillingSource,
  ): Promise<ProductView> {
    // One key per request: a retried call (a network blip) can't make the product twice.
    const key = randomUUID();
    const at = new Date();
    const product = await this.mirror.stripe.products.create(
      { name: fields.name, description: fields.description ?? undefined, active: fields.active, metadata: productMetadata(spec) },
      { idempotencyKey: `product-${key}` },
    );
    await this.mirror.objects.run(product.id, () => this.mirror.applyProduct(product, at));
    for (const [i, price] of prices.entries()) await this.createPrice(product.id, price, `price-${key}-${i}`);
    await this.log.record({
      event: 'product.created',
      subject: { type: 'product', id: product.id },
      source,
      details: { ...fields, ...spec, prices: prices.map((p) => ({ ...p, currency: this.currency })) },
    });
    return this.get(product.id);
  }

  private async createPrice(productId: string, body: NewPrice, idempotencyKey?: string): Promise<Stripe.Price> {
    const at = new Date();
    const price = await this.mirror.stripe.prices.create(
      {
        product: productId,
        currency: this.currency,
        unit_amount: body.unitAmount,
        recurring: { interval: body.interval, interval_count: body.intervalCount },
      },
      idempotencyKey ? { idempotencyKey } : undefined,
    );
    await this.mirror.objects.run(price.id, () => this.mirror.applyPrice(price, at));
    return price;
  }
}

function toView(product: BillingProduct, prices: BillingPrice[]): ProductView {
  const { syncedAt: _s, ...rest } = product;
  return {
    ...rest,
    prices: prices.map(({ product: _p, syncedAt: _ps, productId: _pid, livemode: _l, ...p }) => p),
  };
}

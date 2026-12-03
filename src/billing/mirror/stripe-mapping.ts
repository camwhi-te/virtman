import type Stripe from 'stripe';
import { ADDON_RESOURCES, PRODUCT_KINDS, type AddonResource, type BillingProduct, type ProductKind } from '../catalog/billing-product.entity.js';
import { INTERVALS, type BillingPrice, type Interval } from '../catalog/billing-price.entity.js';
import type { BillingCustomer } from './billing-customer.entity.js';
import type { BillingInvoice } from './billing-invoice.entity.js';
import type { BillingPayment } from './billing-payment.entity.js';
import type { BillingSubscription } from './billing-subscription.entity.js';

/*
 * Stripe objects → mirror rows. Pure: the mirror service adds `userId` (from
 * the customer) and `syncedAt`. Stripe times are Unix seconds.
 */

/** Metadata keys virtman writes on Stripe objects. */
export const META = {
  kind: 'virtman_kind',
  sortOrder: 'virtman_sort_order',
  cores: 'virtman_cores',
  memoryMib: 'virtman_memory_mib',
  diskGib: 'virtman_disk_gib',
  ipv4: 'virtman_ipv4',
  resource: 'virtman_resource',
  unitSize: 'virtman_unit_size',
  maxQuantity: 'virtman_max_quantity',
  userId: 'virtman_user_id',
  orderId: 'virtman_order_id',
} as const;

export const fromUnix = (seconds: number | null | undefined): Date | null => (seconds ? new Date(seconds * 1000) : null);

const idOf = (value: string | { id: string } | null | undefined): string | null =>
  value == null ? null : typeof value === 'string' ? value : value.id;

const intOf = (value: string | undefined): number | null => {
  if (value === undefined || !/^-?\d+$/.test(value.trim())) return null;
  return Number(value.trim());
};

const trimTo = (value: string | null | undefined, max: number): string | null => (value ? value.slice(0, max) : null);

export type ProductRow = Omit<BillingProduct, 'syncedAt'>;

/** A product's row, or null when it isn't one of virtman's (no `virtman_kind`). */
export function productRow(p: Stripe.Product): ProductRow | null {
  const kind = p.metadata?.[META.kind] as ProductKind | undefined;
  if (!kind || !PRODUCT_KINDS.includes(kind)) return null;
  const m = p.metadata;
  const resource = m[META.resource] as AddonResource | undefined;
  return {
    id: p.id,
    kind,
    name: p.name.slice(0, 250),
    description: p.description || null,
    active: p.active,
    sortOrder: intOf(m[META.sortOrder]) ?? 0,
    cores: kind === 'package' ? intOf(m[META.cores]) : null,
    memoryMib: kind === 'package' ? intOf(m[META.memoryMib]) : null,
    diskGib: kind === 'package' ? intOf(m[META.diskGib]) : null,
    ipv4: kind === 'package' ? (intOf(m[META.ipv4]) ?? 1) : null,
    resource: kind === 'addon' && resource && ADDON_RESOURCES.includes(resource) ? resource : null,
    unitSize: kind === 'addon' ? intOf(m[META.unitSize]) : null,
    maxQuantity: kind === 'addon' ? intOf(m[META.maxQuantity]) : null,
    livemode: p.livemode,
    createdAt: fromUnix(p.created)!,
    updatedAt: fromUnix(p.updated) ?? fromUnix(p.created)!,
  };
}

/** The metadata that describes a product to virtman (and that the dashboard can edit). */
export function productMetadata(p: Pick<BillingProduct, 'kind' | 'sortOrder' | 'cores' | 'memoryMib' | 'diskGib' | 'ipv4' | 'resource' | 'unitSize' | 'maxQuantity'>) {
  const s = (v: number | string | null) => (v === null ? '' : String(v)); // '' removes a key
  return {
    [META.kind]: p.kind,
    [META.sortOrder]: s(p.sortOrder),
    [META.cores]: s(p.kind === 'package' ? p.cores : null),
    [META.memoryMib]: s(p.kind === 'package' ? p.memoryMib : null),
    [META.diskGib]: s(p.kind === 'package' ? p.diskGib : null),
    [META.ipv4]: s(p.kind === 'package' ? p.ipv4 : null),
    [META.resource]: s(p.kind === 'addon' ? p.resource : null),
    [META.unitSize]: s(p.kind === 'addon' ? p.unitSize : null),
    [META.maxQuantity]: s(p.kind === 'addon' ? p.maxQuantity : null),
  };
}

export type PriceRow = Omit<BillingPrice, 'syncedAt'>;

/** A recurring, per-unit price's row; null for one-off, tiered or metered prices, which the store can't sell. */
export function priceRow(p: Stripe.Price): PriceRow | null {
  const interval = p.recurring?.interval as Interval | undefined;
  if (!interval || !INTERVALS.includes(interval) || p.unit_amount == null || p.billing_scheme !== 'per_unit') return null;
  if (p.recurring?.usage_type && p.recurring.usage_type !== 'licensed') return null;
  return {
    id: p.id,
    productId: idOf(p.product)!,
    unitAmount: p.unit_amount,
    currency: p.currency,
    interval,
    intervalCount: p.recurring!.interval_count,
    active: p.active,
    livemode: p.livemode,
    createdAt: fromUnix(p.created)!,
  };
}

export type CustomerRow = Omit<BillingCustomer, 'syncedAt' | 'user'>;

/** The user it belongs to is `virtman_user_id` from its metadata, checked against users by the caller. */
export function customerRow(c: Stripe.Customer): CustomerRow {
  return {
    id: c.id,
    userId: c.metadata?.[META.userId] || null,
    email: trimTo(c.email, 254),
    name: trimTo(c.name, 256),
    currency: c.currency ?? null,
    balance: c.balance ?? 0,
    delinquent: !!c.delinquent,
    deleted: false,
    livemode: c.livemode,
    createdAt: fromUnix(c.created)!,
  };
}

export type SubscriptionRow = Omit<BillingSubscription, 'syncedAt' | 'userId'>;

export function subscriptionRow(s: Stripe.Subscription): SubscriptionRow {
  const items = s.items.data;
  const first = items[0];
  return {
    id: s.id,
    customerId: idOf(s.customer)!,
    orderId: s.metadata?.[META.orderId] || null,
    status: s.status,
    description: trimTo(s.description, 500),
    currency: s.currency,
    amount: items.reduce((sum, i) => sum + (i.price.unit_amount ?? 0) * (i.quantity ?? 1), 0),
    interval: first?.price.recurring?.interval ?? null,
    intervalCount: first?.price.recurring?.interval_count ?? null,
    lines: items.map((i) => ({
      itemId: i.id,
      priceId: i.price.id,
      productId: idOf(i.price.product)!,
      quantity: i.quantity ?? 1,
      unitAmount: i.price.unit_amount ?? null,
    })),
    // Periods are per item since the 2025-03-31 API: they're the same for every item here.
    currentPeriodStart: first ? fromUnix(first.current_period_start) : null,
    currentPeriodEnd: first ? fromUnix(first.current_period_end) : null,
    cancelAtPeriodEnd: s.cancel_at_period_end,
    cancelAt: fromUnix(s.cancel_at),
    canceledAt: fromUnix(s.canceled_at),
    endedAt: fromUnix(s.ended_at),
    latestInvoiceId: idOf(s.latest_invoice),
    livemode: s.livemode,
    createdAt: fromUnix(s.created)!,
  };
}

export type InvoiceRow = Omit<BillingInvoice, 'syncedAt' | 'userId'>;

export function invoiceRow(i: Stripe.Invoice): InvoiceRow {
  const sub = i.parent?.subscription_details?.subscription;
  return {
    id: i.id!,
    customerId: idOf(i.customer as string | { id: string } | null),
    subscriptionId: idOf(sub ?? null),
    number: i.number ?? null,
    status: i.status ?? null,
    billingReason: i.billing_reason ?? null,
    currency: i.currency,
    total: i.total,
    amountDue: i.amount_due,
    amountPaid: i.amount_paid,
    amountRemaining: i.amount_remaining,
    customerEmail: trimTo(i.customer_email, 254),
    hostedInvoiceUrl: trimTo(i.hosted_invoice_url, 1000),
    invoicePdf: trimTo(i.invoice_pdf, 1000),
    lines: (i.lines?.data ?? []).map((l) => ({
      description: l.description ?? null,
      amount: l.amount,
      quantity: l.quantity ?? null,
      priceId: idOf(l.pricing?.price_details?.price ?? null),
    })),
    paymentIntentIds: (i.payments?.data ?? [])
      .map((p) => idOf(p.payment.payment_intent ?? null))
      .filter((id): id is string => !!id),
    periodStart: fromUnix(i.period_start),
    periodEnd: fromUnix(i.period_end),
    dueDate: fromUnix(i.due_date),
    paidAt: fromUnix(i.status_transitions?.paid_at),
    livemode: i.livemode,
    createdAt: fromUnix(i.created)!,
  };
}

export type PaymentRow = Omit<BillingPayment, 'syncedAt' | 'userId' | 'invoiceId'>;

export function paymentRow(c: Stripe.Charge): PaymentRow {
  const details = c.payment_method_details;
  const card = details?.card;
  return {
    id: c.id,
    customerId: idOf(c.customer as string | { id: string } | null),
    paymentIntentId: idOf(c.payment_intent),
    status: c.status,
    amount: c.amount,
    amountRefunded: c.amount_refunded,
    refunded: c.refunded,
    currency: c.currency,
    description: trimTo(c.description, 500),
    methodBrand: trimTo(card?.brand ?? details?.type ?? null, 32),
    methodLast4: card?.last4 ?? null,
    failureMessage: trimTo(c.failure_message, 500),
    receiptUrl: trimTo(c.receipt_url, 1000),
    livemode: c.livemode,
    createdAt: fromUnix(c.created)!,
  };
}

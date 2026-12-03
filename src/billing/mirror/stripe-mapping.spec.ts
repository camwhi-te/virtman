import type Stripe from 'stripe';
import { invoiceRow, paymentRow, priceRow, productMetadata, productRow, subscriptionRow } from './stripe-mapping.js';

const product = (metadata: Record<string, string>, extra: Partial<Stripe.Product> = {}) =>
  ({ id: 'prod_1', name: 'Small', description: '', active: true, metadata, livemode: false, created: 1_800_000_000, updated: 1_800_000_100, ...extra }) as Stripe.Product;

describe('Stripe mapping', () => {
  it("skips products that aren't virtman's", () => {
    expect(productRow(product({}))).toBeNull();
    expect(productRow(product({ virtman_kind: 'gift-card' }))).toBeNull();
  });

  it('reads a package from its metadata, and writes it back the same', () => {
    const row = productRow(product({ virtman_kind: 'package', virtman_cores: '2', virtman_memory_mib: '2048', virtman_disk_gib: '40', virtman_sort_order: '3' }))!;
    expect(row).toMatchObject({ kind: 'package', cores: 2, memoryMib: 2048, diskGib: 40, ipv4: 1, sortOrder: 3, description: null, resource: null });
    expect(productRow(product(productMetadata(row)))).toMatchObject({ cores: 2, memoryMib: 2048, diskGib: 40, ipv4: 1, sortOrder: 3 });
  });

  it('ignores package specs on an add-on, and junk numbers', () => {
    const row = productRow(product({ virtman_kind: 'addon', virtman_resource: 'disk', virtman_unit_size: '10', virtman_max_quantity: 'lots', virtman_cores: '8' }))!;
    expect(row).toMatchObject({ kind: 'addon', resource: 'disk', unitSize: 10, maxQuantity: null, cores: null });
  });

  it('only mirrors recurring per-unit licensed prices', () => {
    const base = { id: 'price_1', product: 'prod_1', unit_amount: 500, currency: 'gbp', active: true, livemode: false, created: 1, billing_scheme: 'per_unit' } as const;
    expect(priceRow({ ...base, recurring: { interval: 'month', interval_count: 3, usage_type: 'licensed' } } as unknown as Stripe.Price)).toMatchObject({ interval: 'month', intervalCount: 3, unitAmount: 500 });
    expect(priceRow({ ...base, recurring: null } as unknown as Stripe.Price)).toBeNull();
    expect(priceRow({ ...base, recurring: { interval: 'month', interval_count: 1, usage_type: 'metered' } } as unknown as Stripe.Price)).toBeNull();
    expect(priceRow({ ...base, billing_scheme: 'tiered', recurring: { interval: 'month', interval_count: 1 } } as unknown as Stripe.Price)).toBeNull();
  });

  it('totals a subscription and takes its period from the items', () => {
    const item = (price: number, quantity: number) => ({ id: `si_${price}`, quantity, current_period_start: 100, current_period_end: 200, price: { id: `price_${price}`, product: 'prod_1', unit_amount: price, recurring: { interval: 'month', interval_count: 1 } } });
    const row = subscriptionRow({
      id: 'sub_1', customer: { id: 'cus_1' }, status: 'past_due', currency: 'gbp', description: null, metadata: { virtman_order_id: 'o-1' },
      items: { data: [item(500, 1), item(200, 2)] }, cancel_at_period_end: false, cancel_at: null, canceled_at: null, ended_at: null, latest_invoice: 'in_1', livemode: false, created: 50,
    } as unknown as Stripe.Subscription);
    expect(row).toMatchObject({ customerId: 'cus_1', orderId: 'o-1', amount: 900, interval: 'month', currentPeriodEnd: new Date(200_000), latestInvoiceId: 'in_1' });
    expect(row.lines).toHaveLength(2);
  });

  it("finds an invoice's subscription and payments where the current API puts them", () => {
    const row = invoiceRow({
      id: 'in_1', customer: 'cus_1', parent: { subscription_details: { subscription: 'sub_1' } }, status: 'paid', currency: 'gbp', total: 700, amount_due: 700, amount_paid: 700, amount_remaining: 0,
      lines: { data: [{ description: 'Small', amount: 500, quantity: 1, pricing: { price_details: { price: 'price_1' } } }] },
      payments: { data: [{ payment: { payment_intent: 'pi_1' } }, { payment: { payment_intent: { id: 'pi_2' } } }] },
      period_start: 1, period_end: 2, status_transitions: { paid_at: 3 }, livemode: false, created: 1,
    } as unknown as Stripe.Invoice);
    expect(row).toMatchObject({ subscriptionId: 'sub_1', paymentIntentIds: ['pi_1', 'pi_2'], paidAt: new Date(3000), lines: [{ priceId: 'price_1', amount: 500 }] });
  });

  it('describes a payment by its card, or its method type', () => {
    const base = { id: 'ch_1', customer: 'cus_1', payment_intent: 'pi_1', status: 'succeeded', amount: 700, amount_refunded: 0, refunded: false, currency: 'gbp', livemode: false, created: 1 };
    expect(paymentRow({ ...base, payment_method_details: { type: 'card', card: { brand: 'visa', last4: '4242' } } } as unknown as Stripe.Charge)).toMatchObject({ methodBrand: 'visa', methodLast4: '4242' });
    expect(paymentRow({ ...base, payment_method_details: { type: 'bacs_debit' } } as unknown as Stripe.Charge)).toMatchObject({ methodBrand: 'bacs_debit', methodLast4: null });
  });
});

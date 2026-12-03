/**
 * An in-memory stand-in for the parts of the Stripe SDK virtman uses, with
 * random latency on every call so concurrent requests interleave as they
 * would against the real API. Honors idempotency keys (same key, same
 * answer) and records every write in `calls`.
 */

type Obj = Record<string, any>;
type Opts = { idempotencyKey?: string } | undefined;

let seq = 0;
const nextId = (prefix: string) => `${prefix}_${(++seq).toString(36).padStart(8, '0')}${Math.random().toString(36).slice(2, 8)}`;
const nowSec = () => Math.floor(Date.now() / 1000);

class StripeError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly type = 'StripeInvalidRequestError',
  ) {
    super(message);
  }
}

/** A list answer that's also auto-paginated (`for await`), like the SDK's. */
function list<T>(items: T[]) {
  const page = { object: 'list', data: items, has_more: false };
  const promise = Promise.resolve(page);
  return Object.assign(promise, {
    async *[Symbol.asyncIterator]() {
      for (const item of items) yield item;
    },
  });
}

export interface FakeStripe {
  client: any;
  /** Every write: `products.create`, `customers.create`, … with its arguments. */
  calls: { method: string; args: unknown[] }[];
  count(method: string): number;
  store: {
    products: Map<string, Obj>;
    prices: Map<string, Obj>;
    customers: Map<string, Obj>;
    subscriptions: Map<string, Obj>;
    invoices: Map<string, Obj>;
    charges: Map<string, Obj>;
    sessions: Map<string, Obj>;
    events: Obj[];
  };
  /** Max random delay per call, ms (0 turns it off). */
  latencyMs: number;
  /** The customer completes Checkout: a paid, active subscription with an invoice and a charge. */
  pay(sessionId: string): Obj;
  /** Changes a subscription's status (as Stripe's dunning or a cancellation would) and records an event. */
  setSubscriptionStatus(id: string, status: string, extra?: Obj): Obj;
  /** Lets a session expire unpaid. */
  expire(sessionId: string): void;
}

export function createFakeStripe(): FakeStripe {
  const store: FakeStripe['store'] = {
    products: new Map(),
    prices: new Map(),
    customers: new Map(),
    subscriptions: new Map(),
    invoices: new Map(),
    charges: new Map(),
    sessions: new Map(),
    events: [],
  };
  const calls: FakeStripe['calls'] = [];
  const idempotent = new Map<string, unknown>();
  const fake = { latencyMs: 4 } as FakeStripe;

  const delay = () => new Promise((r) => setTimeout(r, fake.latencyMs ? Math.random() * fake.latencyMs : 0));
  const clone = <T>(o: T): T => structuredClone(o);

  function event(type: string, object: Obj) {
    store.events.push({ id: nextId('evt'), object: 'event', type, created: nowSec(), data: { object: clone(object) } });
  }

  /** A write: latency, idempotency, and a record of the call. */
  function write<A extends unknown[], R>(method: string, fn: (...args: A) => R) {
    return async (...args: A): Promise<R> => {
      await delay();
      const opts = args.at(-1) as Opts;
      const key = opts && typeof opts === 'object' && 'idempotencyKey' in opts ? `${method}:${opts.idempotencyKey}` : null;
      if (key && idempotent.has(key)) return clone(idempotent.get(key) as R);
      calls.push({ method, args: clone(args) });
      const result = fn(...args);
      if (key) idempotent.set(key, clone(result));
      await delay();
      return clone(result);
    };
  }

  function read<A extends unknown[], R>(fn: (...args: A) => R) {
    return async (...args: A): Promise<R> => {
      await delay();
      return clone(fn(...args));
    };
  }

  const must = (map: Map<string, Obj>, id: string) => {
    const o = map.get(id);
    if (!o) throw new StripeError(`No such object: '${id}'`, 'resource_missing');
    return o;
  };

  const withPayments = (inv: Obj) => inv;

  const client = {
    balance: { retrieve: read(() => ({ livemode: false })) },
    accounts: { retrieveCurrent: read(() => ({ id: 'acct_fake', settings: { dashboard: { display_name: 'Fake' } } })) },

    products: {
      create: write('products.create', (p: Obj) => {
        const product = { id: nextId('prod'), object: 'product', active: p.active ?? true, name: p.name, description: p.description ?? null, metadata: { ...p.metadata }, livemode: false, created: nowSec(), updated: nowSec() };
        store.products.set(product.id, product);
        event('product.created', product);
        return product;
      }),
      update: write('products.update', (id: string, p: Obj) => {
        const product = must(store.products, id);
        if (p.name !== undefined) product.name = p.name;
        if (p.description !== undefined) product.description = p.description || null;
        if (p.active !== undefined) product.active = p.active;
        if (p.metadata) {
          for (const [k, v] of Object.entries(p.metadata)) {
            if (v === '') delete product.metadata[k];
            else product.metadata[k] = v;
          }
        }
        product.updated = nowSec();
        event('product.updated', product);
        return product;
      }),
      retrieve: read((id: string) => must(store.products, id)),
      list: (_p?: Obj) => list([...store.products.values()].map(clone)),
    },

    prices: {
      create: write('prices.create', (p: Obj) => {
        const price = {
          id: nextId('price'), object: 'price', active: true, product: p.product, currency: p.currency, unit_amount: p.unit_amount, billing_scheme: 'per_unit',
          recurring: { interval: p.recurring.interval, interval_count: p.recurring.interval_count ?? 1, usage_type: 'licensed' }, livemode: false, created: nowSec(),
        };
        store.prices.set(price.id, price);
        event('price.created', price);
        return price;
      }),
      update: write('prices.update', (id: string, p: Obj) => {
        const price = must(store.prices, id);
        if (p.active !== undefined) price.active = p.active;
        event('price.updated', price);
        return price;
      }),
      retrieve: read((id: string) => must(store.prices, id)),
      list: (p?: Obj) => list([...store.prices.values()].filter((x) => !p?.product || x.product === p.product).map(clone)),
    },

    customers: {
      create: write('customers.create', (p: Obj) => {
        const customer = { id: nextId('cus'), object: 'customer', email: p.email ?? null, name: p.name ?? null, metadata: { ...p.metadata }, currency: null, balance: 0, delinquent: false, livemode: false, created: nowSec() };
        store.customers.set(customer.id, customer);
        event('customer.created', customer);
        return customer;
      }),
      retrieve: read((id: string) => must(store.customers, id)),
      // Like Stripe's, it's eventually consistent: new customers aren't found at once.
      search: read((_p: Obj) => ({ object: 'search_result', data: [], has_more: false })),
      list: (_p?: Obj) => list([...store.customers.values()].map(clone)),
    },

    subscriptions: {
      retrieve: read((id: string) => must(store.subscriptions, id)),
      update: write('subscriptions.update', (id: string, p: Obj) => {
        const sub = must(store.subscriptions, id);
        if (p.cancel_at_period_end !== undefined) sub.cancel_at_period_end = p.cancel_at_period_end;
        if (p.cancel_at !== undefined) sub.cancel_at = p.cancel_at;
        event('customer.subscription.updated', sub);
        return sub;
      }),
      cancel: write('subscriptions.cancel', (id: string) => {
        const sub = must(store.subscriptions, id);
        if (sub.status === 'canceled') throw new StripeError('Already canceled', 'resource_missing');
        Object.assign(sub, { status: 'canceled', canceled_at: nowSec(), ended_at: nowSec() });
        event('customer.subscription.deleted', sub);
        return sub;
      }),
      list: (p?: Obj) => list([...store.subscriptions.values()].filter((s) => !p?.customer || s.customer === p.customer).map(clone)),
    },

    invoices: {
      retrieve: read((id: string) => withPayments(must(store.invoices, id))),
      list: (p?: Obj) => list([...store.invoices.values()].filter((i) => !p?.customer || i.customer === p.customer).map(clone)),
      voidInvoice: write('invoices.voidInvoice', (id: string) => {
        const inv = must(store.invoices, id);
        if (inv.status !== 'open') throw new StripeError('Not open', 'invoice_not_open');
        inv.status = 'void';
        event('invoice.voided', inv);
        return inv;
      }),
    },

    charges: {
      retrieve: read((id: string) => must(store.charges, id)),
      list: (p?: Obj) => list([...store.charges.values()].filter((c) => !p?.customer || c.customer === p.customer).map(clone)),
    },

    refunds: {
      create: write('refunds.create', (p: Obj) => {
        const charge = must(store.charges, p.charge);
        const left = charge.amount_captured - charge.amount_refunded;
        if (p.amount > left) throw new StripeError('Refund exceeds charge', 'charge_already_refunded');
        charge.amount_refunded += p.amount;
        charge.refunded = charge.amount_refunded === charge.amount_captured;
        const refund = { id: nextId('re'), object: 'refund', charge: charge.id, amount: p.amount };
        event('charge.refunded', charge);
        return refund;
      }),
    },

    checkout: {
      sessions: {
        create: write('checkout.sessions.create', (p: Obj) => {
          const id = nextId('cs_test');
          const session = {
            id, object: 'checkout.session', status: 'open', payment_status: 'unpaid', customer: p.customer, client_reference_id: p.client_reference_id ?? null,
            metadata: { ...p.metadata }, subscription: null, url: `https://checkout.stripe.test/${id}`, expires_at: p.expires_at, amount_total: null,
            _lineItems: p.line_items, _subscriptionData: p.subscription_data,
          };
          store.sessions.set(id, session);
          return session;
        }),
        retrieve: read((id: string) => must(store.sessions, id)),
        expire: write('checkout.sessions.expire', (id: string) => {
          const session = must(store.sessions, id);
          if (session.status !== 'open') throw new StripeError('Session is not open', 'checkout_session_not_open');
          session.status = 'expired';
          event('checkout.session.expired', session);
          return session;
        }),
      },
    },

    billingPortal: {
      sessions: { create: write('billingPortal.sessions.create', (p: Obj) => ({ id: nextId('bps'), url: `https://billing.stripe.test/${p.customer}`, customer: p.customer })) },
      configurations: {
        list: (_p?: Obj) => list([] as Obj[]),
        create: write('billingPortal.configurations.create', (p: Obj) => ({ id: nextId('bpc'), metadata: p.metadata })),
      },
    },

    events: {
      // Newest first, like Stripe; `ending_before` gives the ones after it.
      list: async (p: Obj = {}) => {
        await delay();
        let events = [...store.events];
        if (p.ending_before) {
          const at = events.findIndex((e) => e.id === p.ending_before);
          if (at < 0) throw new StripeError('No such event', 'resource_missing');
          events = events.slice(at + 1);
        }
        const newestFirst = events.reverse().map(clone);
        const limit = p.limit ?? 10;
        // ending_before pages from the cursor up: the oldest `limit` after it, still newest first.
        const page = p.ending_before ? newestFirst.slice(Math.max(0, newestFirst.length - limit)) : newestFirst.slice(0, limit);
        return { object: 'list', data: page, has_more: newestFirst.length > limit };
      },
    },
  };

  function pay(sessionId: string) {
    const session = must(store.sessions, sessionId);
    if (session.status !== 'open') throw new Error(`Session is ${session.status}`);
    const start = nowSec();
    const end = start + 30 * 86400;
    const subId = nextId('sub');
    const items = (session._lineItems as Obj[]).map((li) => {
      const price = must(store.prices, li.price);
      return { id: nextId('si'), object: 'subscription_item', price: clone(price), quantity: li.quantity, current_period_start: start, current_period_end: end };
    });
    const amount = items.reduce((s, i) => s + i.price.unit_amount * i.quantity, 0);
    const invId = nextId('in');
    const piId = nextId('pi');
    const sub = {
      id: subId, object: 'subscription', customer: session.customer, status: 'active', currency: items[0].price.currency, description: session._subscriptionData?.description ?? null,
      metadata: { ...session._subscriptionData?.metadata }, items: { object: 'list', data: items }, cancel_at_period_end: false, cancel_at: null, canceled_at: null,
      ended_at: null, latest_invoice: invId, livemode: false, created: start,
    };
    store.subscriptions.set(subId, sub);
    const invoice = {
      id: invId, object: 'invoice', customer: session.customer, parent: { type: 'subscription_details', subscription_details: { subscription: subId, metadata: sub.metadata } },
      number: `FAKE-${store.invoices.size + 1}`, status: 'paid', billing_reason: 'subscription_create', currency: sub.currency, total: amount, amount_due: amount, amount_paid: amount,
      amount_remaining: 0, customer_email: null, hosted_invoice_url: `https://invoice.stripe.test/${invId}`, invoice_pdf: null,
      lines: { data: items.map((i) => ({ description: i.price.id, amount: i.price.unit_amount * i.quantity, quantity: i.quantity, pricing: { price_details: { price: i.price.id } } })) },
      payments: { data: [{ payment: { type: 'payment_intent', payment_intent: piId } }] },
      period_start: start, period_end: end, due_date: null, status_transitions: { paid_at: start }, livemode: false, created: start,
    };
    store.invoices.set(invId, invoice);
    const charge = {
      id: nextId('ch'), object: 'charge', customer: session.customer, payment_intent: piId, status: 'succeeded', amount, amount_captured: amount, amount_refunded: 0, refunded: false,
      currency: sub.currency, description: 'Subscription creation', payment_method_details: { type: 'card', card: { brand: 'visa', last4: '4242' } }, failure_message: null,
      receipt_url: 'https://receipt.stripe.test', livemode: false, created: start,
    };
    store.charges.set(charge.id, charge);
    Object.assign(session, { status: 'complete', payment_status: 'paid', subscription: subId, amount_total: amount });
    event('customer.subscription.created', sub);
    event('invoice.paid', invoice);
    event('charge.succeeded', charge);
    event('checkout.session.completed', session);
    return clone(sub);
  }

  function setSubscriptionStatus(id: string, status: string, extra: Obj = {}) {
    const sub = must(store.subscriptions, id);
    Object.assign(sub, { status }, extra);
    event(status === 'canceled' ? 'customer.subscription.deleted' : 'customer.subscription.updated', sub);
    return clone(sub);
  }

  function expire(sessionId: string) {
    const session = must(store.sessions, sessionId);
    session.status = 'expired';
    event('checkout.session.expired', session);
  }

  return Object.assign(fake, { client, calls, store, pay, setSubscriptionStatus, expire, count: (m: string) => calls.filter((c) => c.method === m).length });
}

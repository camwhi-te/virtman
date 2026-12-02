import { Inject, Injectable } from '@nestjs/common';
import type Stripe from 'stripe';
import { STRIPE_CLIENT } from './stripe.client.js';

export interface StripeConnectionResult {
  configured: boolean;
  ok: boolean;
  /** `test` or `live`, from Stripe's own answer, not the key's prefix. */
  mode: 'test' | 'live' | null;
  accountId: string | null;
  accountName: string | null;
  latencyMs: number | null;
  error: string | null;
  checkedAt: string;
}

@Injectable()
export class StripeService {
  constructor(@Inject(STRIPE_CLIENT) private readonly stripe: Stripe | null) {}

  get configured(): boolean {
    return this.stripe !== null;
  }

  /**
   * One round trip to Stripe with the configured key: reads the balance
   * (which says live or test) and, where the key may, the account. Failures
   * are in the result, not thrown.
   */
  async testConnection(): Promise<StripeConnectionResult> {
    const checkedAt = new Date().toISOString();
    const base = { mode: null, accountId: null, accountName: null, latencyMs: null, checkedAt };
    if (!this.stripe) {
      return { ...base, configured: false, ok: false, error: 'STRIPE_SECRET_KEY is not set in .env.' };
    }
    const started = performance.now();
    try {
      const [balance, account] = await Promise.all([
        this.stripe.balance.retrieve(),
        // A restricted key may not read the account; the balance alone proves the connection.
        this.stripe.accounts.retrieveCurrent().catch(() => null),
      ]);
      return {
        ...base,
        configured: true,
        ok: true,
        mode: balance.livemode ? 'live' : 'test',
        accountId: account?.id ?? null,
        accountName: account?.settings?.dashboard?.display_name ?? account?.business_profile?.name ?? null,
        latencyMs: Math.round(performance.now() - started),
        error: null,
      };
    } catch (error) {
      return {
        ...base,
        configured: true,
        ok: false,
        latencyMs: Math.round(performance.now() - started),
        error: describeStripeError(error),
      };
    }
  }
}

function describeStripeError(error: unknown): string {
  const e = error as { type?: string; message?: string };
  switch (e?.type) {
    case 'StripeAuthenticationError':
      return 'Stripe rejected the key: check STRIPE_SECRET_KEY in .env.';
    case 'StripePermissionError':
      return 'The key is valid but not allowed to read the balance.';
    case 'StripeConnectionError':
      return "Couldn't reach Stripe: check this server's network access to api.stripe.com.";
    case 'StripeRateLimitError':
      return 'Stripe is rate limiting this key. Try again in a moment.';
    default:
      return e?.message ? `Stripe error: ${e.message}` : 'Unknown error talking to Stripe.';
  }
}

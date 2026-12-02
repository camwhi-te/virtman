import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import type { Env } from '../config/env.js';

/** The Stripe SDK client, or null when STRIPE_SECRET_KEY isn't set. Tests override this token. */
export const STRIPE_CLIENT = Symbol('STRIPE_CLIENT');

export const stripeClientProvider = {
  provide: STRIPE_CLIENT,
  inject: [ConfigService],
  useFactory: (config: ConfigService<Env, true>): Stripe | null => {
    const key = config.get('STRIPE_SECRET_KEY', { infer: true });
    return key ? new Stripe(key, { maxNetworkRetries: 1, timeout: 15_000, appInfo: { name: 'virtman' } }) : null;
  },
};

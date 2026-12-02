import { Module } from '@nestjs/common';
import { stripeClientProvider } from './stripe.client.js';
import { StripeService } from './stripe.service.js';

/** Billing through Stripe. For now: the client and a connection test. */
@Module({
  providers: [stripeClientProvider, StripeService],
  exports: [StripeService],
})
export class BillingModule {}

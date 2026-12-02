import { Controller, HttpCode, Post } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { StripeService } from '../../billing/stripe.service.js';
import { AdminPolicy } from '../admin.policy.js';

@Can(AdminPolicy, 'administer')
@Controller('admin/billing')
export class AdminBillingController {
  constructor(private readonly stripe: StripeService) {}

  /** "Test": one call to Stripe with STRIPE_SECRET_KEY. A failure is `ok: false` in a 200, not an error. */
  @Post('stripe/test')
  @HttpCode(200)
  testStripe() {
    return this.stripe.testConnection();
  }
}

import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/** One line of a subscription: a price and how many. */
export interface SubscriptionLine {
  itemId: string;
  priceId: string;
  productId: string;
  quantity: number;
  unitAmount: number | null;
}

/**
 * virtman's mirror of a Stripe Subscription. `orderId` comes from its
 * `virtman_order_id` metadata, set when the store's checkout made it.
 */
@Entity('billing_subscriptions')
export class BillingSubscription {
  /** `sub_…` */
  @PrimaryColumn({ type: 'varchar', length: 64 })
  id: string;

  @Index('idx_billing_subscriptions_customer')
  @Column({ name: 'customer_id', type: 'varchar', length: 64 })
  customerId: string;

  /** The customer's user, when it has one. */
  @Index('idx_billing_subscriptions_user')
  @Column({ name: 'user_id', type: 'varchar', length: 36, nullable: true })
  userId: string | null;

  @Index('idx_billing_subscriptions_order')
  @Column({ name: 'order_id', type: 'varchar', length: 36, nullable: true })
  orderId: string | null;

  /** `active`, `past_due`, `unpaid`, `canceled`, `incomplete`, `incomplete_expired`, `trialing`, `paused`. */
  @Index('idx_billing_subscriptions_status')
  @Column({ type: 'varchar', length: 24 })
  status: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  description: string | null;

  @Column({ type: 'varchar', length: 3 })
  currency: string;

  /** What a period costs, all lines together (before discounts and tax). */
  @Column({ type: 'int' })
  amount: number;

  @Column({ type: 'varchar', length: 8, nullable: true })
  interval: string | null;

  @Column({ name: 'interval_count', type: 'int', nullable: true })
  intervalCount: number | null;

  @Column({ type: 'simple-json' })
  lines: SubscriptionLine[];

  @Column({ name: 'current_period_start', type: 'datetime', precision: 3, nullable: true })
  currentPeriodStart: Date | null;

  @Column({ name: 'current_period_end', type: 'datetime', precision: 3, nullable: true })
  currentPeriodEnd: Date | null;

  @Column({ name: 'cancel_at_period_end', type: 'boolean', default: false })
  cancelAtPeriodEnd: boolean;

  @Column({ name: 'cancel_at', type: 'datetime', precision: 3, nullable: true })
  cancelAt: Date | null;

  @Column({ name: 'canceled_at', type: 'datetime', precision: 3, nullable: true })
  canceledAt: Date | null;

  @Column({ name: 'ended_at', type: 'datetime', precision: 3, nullable: true })
  endedAt: Date | null;

  @Column({ name: 'latest_invoice_id', type: 'varchar', length: 64, nullable: true })
  latestInvoiceId: string | null;

  @Column({ type: 'boolean', default: false })
  livemode: boolean;

  @Index('idx_billing_subscriptions_created')
  @Column({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;

  @Column({ name: 'synced_at', type: 'datetime', precision: 3 })
  syncedAt: Date;
}

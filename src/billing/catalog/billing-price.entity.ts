import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { BillingProduct } from './billing-product.entity.js';

export const INTERVALS = ['day', 'week', 'month', 'year'] as const;
export type Interval = (typeof INTERVALS)[number];

/**
 * A recurring Stripe Price of one of virtman's products: what a billing
 * period costs. Stripe prices can't change amount: a new amount is a new
 * price, and the old one is archived (subscriptions on it keep paying it).
 * Only recurring prices are mirrored.
 */
@Entity('billing_prices')
@Index('idx_billing_prices_product', ['productId', 'active'])
export class BillingPrice {
  /** The Stripe price id (`price_…`). */
  @PrimaryColumn({ type: 'varchar', length: 64 })
  id: string;

  @Column({ name: 'product_id', type: 'varchar', length: 64 })
  productId: string;

  @ManyToOne(() => BillingProduct, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id' })
  product?: Relation<BillingProduct>;

  /** In the currency's smallest unit (pence). */
  @Column({ name: 'unit_amount', type: 'int' })
  unitAmount: number;

  @Column({ type: 'varchar', length: 3 })
  currency: string;

  @Column({ type: 'varchar', length: 8 })
  interval: Interval;

  @Column({ name: 'interval_count', type: 'int' })
  intervalCount: number;

  @Column({ type: 'boolean', default: true })
  active: boolean;

  @Column({ type: 'boolean', default: false })
  livemode: boolean;

  @Column({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;

  @Column({ name: 'synced_at', type: 'datetime', precision: 3 })
  syncedAt: Date;
}

import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * virtman's mirror of a Stripe Charge: one attempt to take money, whether
 * it worked or not, and what was refunded of it.
 */
@Entity('billing_payments')
export class BillingPayment {
  /** `ch_…` */
  @PrimaryColumn({ type: 'varchar', length: 64 })
  id: string;

  @Index('idx_billing_payments_customer')
  @Column({ name: 'customer_id', type: 'varchar', length: 64, nullable: true })
  customerId: string | null;

  @Index('idx_billing_payments_user')
  @Column({ name: 'user_id', type: 'varchar', length: 36, nullable: true })
  userId: string | null;

  @Index('idx_billing_payments_invoice')
  @Column({ name: 'invoice_id', type: 'varchar', length: 64, nullable: true })
  invoiceId: string | null;

  @Column({ name: 'payment_intent_id', type: 'varchar', length: 64, nullable: true })
  paymentIntentId: string | null;

  /** `succeeded`, `pending`, `failed`. */
  @Index('idx_billing_payments_status')
  @Column({ type: 'varchar', length: 16 })
  status: string;

  @Column({ type: 'int' })
  amount: number;

  @Column({ name: 'amount_refunded', type: 'int', default: 0 })
  amountRefunded: number;

  @Column({ type: 'boolean', default: false })
  refunded: boolean;

  @Column({ type: 'varchar', length: 3 })
  currency: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  description: string | null;

  /** `visa`, `mastercard`, … or the payment method's type when it isn't a card. */
  @Column({ name: 'method_brand', type: 'varchar', length: 32, nullable: true })
  methodBrand: string | null;

  @Column({ name: 'method_last4', type: 'varchar', length: 4, nullable: true })
  methodLast4: string | null;

  @Column({ name: 'failure_message', type: 'varchar', length: 500, nullable: true })
  failureMessage: string | null;

  @Column({ name: 'receipt_url', type: 'varchar', length: 1000, nullable: true })
  receiptUrl: string | null;

  @Column({ type: 'boolean', default: false })
  livemode: boolean;

  @Index('idx_billing_payments_created')
  @Column({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;

  @Column({ name: 'synced_at', type: 'datetime', precision: 3 })
  syncedAt: Date;
}

import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/** One line of an invoice, as much as a list needs. */
export interface InvoiceLine {
  description: string | null;
  amount: number;
  quantity: number | null;
  priceId: string | null;
}

/** virtman's mirror of a Stripe Invoice. */
@Entity('billing_invoices')
export class BillingInvoice {
  /** `in_…` */
  @PrimaryColumn({ type: 'varchar', length: 64 })
  id: string;

  @Index('idx_billing_invoices_customer')
  @Column({ name: 'customer_id', type: 'varchar', length: 64, nullable: true })
  customerId: string | null;

  @Index('idx_billing_invoices_user')
  @Column({ name: 'user_id', type: 'varchar', length: 36, nullable: true })
  userId: string | null;

  @Index('idx_billing_invoices_subscription')
  @Column({ name: 'subscription_id', type: 'varchar', length: 64, nullable: true })
  subscriptionId: string | null;

  /** Set once finalized: `ABC-0001`. */
  @Column({ type: 'varchar', length: 64, nullable: true })
  number: string | null;

  /** `draft`, `open`, `paid`, `uncollectible`, `void`. */
  @Index('idx_billing_invoices_status')
  @Column({ type: 'varchar', length: 16, nullable: true })
  status: string | null;

  @Column({ name: 'billing_reason', type: 'varchar', length: 32, nullable: true })
  billingReason: string | null;

  @Column({ type: 'varchar', length: 3 })
  currency: string;

  @Column({ type: 'int' })
  total: number;

  @Column({ name: 'amount_due', type: 'int' })
  amountDue: number;

  @Column({ name: 'amount_paid', type: 'int' })
  amountPaid: number;

  @Column({ name: 'amount_remaining', type: 'int' })
  amountRemaining: number;

  @Column({ name: 'customer_email', type: 'varchar', length: 254, nullable: true })
  customerEmail: string | null;

  @Column({ name: 'hosted_invoice_url', type: 'varchar', length: 1000, nullable: true })
  hostedInvoiceUrl: string | null;

  @Column({ name: 'invoice_pdf', type: 'varchar', length: 1000, nullable: true })
  invoicePdf: string | null;

  @Column({ type: 'simple-json' })
  lines: InvoiceLine[];

  /** The payment intents that paid it (from the invoice's `payments`): how its payments are found. */
  @Column({ name: 'payment_intent_ids', type: 'simple-json' })
  paymentIntentIds: string[];

  @Column({ name: 'period_start', type: 'datetime', precision: 3, nullable: true })
  periodStart: Date | null;

  @Column({ name: 'period_end', type: 'datetime', precision: 3, nullable: true })
  periodEnd: Date | null;

  @Column({ name: 'due_date', type: 'datetime', precision: 3, nullable: true })
  dueDate: Date | null;

  @Column({ name: 'paid_at', type: 'datetime', precision: 3, nullable: true })
  paidAt: Date | null;

  @Column({ type: 'boolean', default: false })
  livemode: boolean;

  @Index('idx_billing_invoices_created')
  @Column({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;

  @Column({ name: 'synced_at', type: 'datetime', precision: 3 })
  syncedAt: Date;
}

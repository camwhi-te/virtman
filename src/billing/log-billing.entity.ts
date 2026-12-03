import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * Append-only history of billing: catalog changes, orders, provisioning,
 * suspensions, admin actions on subscriptions, invoices and payments, and
 * what the Stripe sync found changed (via `stripe`). No foreign keys, so it
 * outlives everything it mentions.
 */
@Entity('log_billing')
@Index('idx_log_billing_subject', ['subjectType', 'subjectId', 'createdAt'])
@Index('idx_log_billing_user', ['userId', 'createdAt'])
export class LogBilling {
  @PrimaryColumn({ type: 'varchar', length: 36 })
  id: string;

  /** `order.created`, `subscription.changed`, `payment.refunded`, … */
  @Column({ type: 'varchar', length: 48 })
  event: string;

  /** `product`, `price`, `image`, `customer`, `subscription`, `invoice`, `payment`, `order`, `sync`. */
  @Column({ name: 'subject_type', type: 'varchar', length: 16 })
  subjectType: string;

  @Column({ name: 'subject_id', type: 'varchar', length: 64, nullable: true })
  subjectId: string | null;

  /** The customer's user, when there is one. */
  @Column({ name: 'user_id', type: 'varchar', length: 36, nullable: true })
  userId: string | null;

  @Column({ name: 'actor_id', type: 'varchar', length: 36, nullable: true })
  actorId: string | null;

  @Column({ name: 'actor_email', type: 'varchar', length: 254, nullable: true })
  actorEmail: string | null;

  /** `admin`, `client`, `cli`, `stripe` (found by the sync) or `system` (the worker's own decisions). */
  @Column({ type: 'varchar', length: 16 })
  via: string;

  @Column({ type: 'simple-json', nullable: true })
  details: Record<string, any> | null; // any: TypeORM's insert typing rejects unknown

  @Column({ type: 'varchar', length: 45, nullable: true })
  ip: string | null;

  @Column({ name: 'user_agent', type: 'varchar', length: 512, nullable: true })
  userAgent: string | null;

  @Index('idx_log_billing_created_at')
  @Column({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;
}

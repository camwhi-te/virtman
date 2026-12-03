import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { User } from '../../users/user.entity.js';

/**
 * virtman's mirror of a Stripe Customer. Linked to a user through the
 * customer's `virtman_user_id` metadata, which virtman sets when it creates
 * one; customers made elsewhere are mirrored without a user.
 */
@Entity('billing_customers')
export class BillingCustomer {
  /** `cus_…` */
  @PrimaryColumn({ type: 'varchar', length: 64 })
  id: string;

  @Index('idx_billing_customers_user')
  @Column({ name: 'user_id', type: 'varchar', length: 36, nullable: true })
  userId: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User> | null;

  @Column({ type: 'varchar', length: 254, nullable: true })
  email: string | null;

  @Column({ type: 'varchar', length: 256, nullable: true })
  name: string | null;

  @Column({ type: 'varchar', length: 3, nullable: true })
  currency: string | null;

  /** Credit (negative) or amount owed (positive), in the smallest unit. */
  @Column({ type: 'int', default: 0 })
  balance: number;

  /** Stripe's flag: the latest invoice failed to be paid. */
  @Column({ type: 'boolean', default: false })
  delinquent: boolean;

  /** Deleted in Stripe: kept for the history it's linked to. */
  @Column({ type: 'boolean', default: false })
  deleted: boolean;

  @Column({ type: 'boolean', default: false })
  livemode: boolean;

  @Column({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;

  @Column({ name: 'synced_at', type: 'datetime', precision: 3 })
  syncedAt: Date;
}

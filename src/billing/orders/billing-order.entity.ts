import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { User } from '../../users/user.entity.js';
import { Vm } from '../../vms/vm.entity.js';

/**
 * Where an order is:
 * - `checkout`: waiting for the customer to pay on Stripe Checkout;
 * - `expired`: the checkout ended without payment;
 * - `paid`: the subscription started, the VM is next;
 * - `provisioning`: the VM is being made;
 * - `active`: the VM is running and paid for;
 * - `failed`: making the VM failed (`error` says why); an admin can retry;
 * - `suspended`: unpaid or cancelled: the VM is stopped and locked;
 * - `terminated`: cancelled and past its grace period: the VM was deleted;
 * - `cancelled`: the subscription ended before there was a VM.
 */
export const ORDER_STATUSES = ['checkout', 'expired', 'paid', 'provisioning', 'active', 'failed', 'suspended', 'terminated', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** An add-on line chosen in the store. */
export interface OrderAddon {
  productId: string;
  /** The add-on's name at the time. */
  name: string;
  priceId: string;
  quantity: number;
}

/** What the VM is made with: the package's specs plus its add-ons. */
export interface OrderSpec {
  cores: number;
  memoryMib: number;
  diskGib: number;
  ipv4: number;
}

/** How the customer signs in to the new VM: an SSH key, a password (sealed until it's used), or both. */
export interface OrderAccess {
  sshKeys: string | null;
  /** SecretBox-sealed, bound to the order id; wiped once the VM is made. */
  sealedPassword: string | null;
}

/**
 * A purchase from the store: virtman's record of a Stripe Checkout and the
 * VM it pays for. Stripe has no "order": the checkout session and the
 * subscription it starts are Stripe's half; this row ties them to the
 * package, OS, hostname and the VM virtman makes.
 */
@Entity('billing_orders')
export class BillingOrder {
  @PrimaryColumn({ type: 'varchar', length: 36 })
  id: string;

  @Index('idx_billing_orders_user')
  @Column({ name: 'user_id', type: 'varchar', length: 36, nullable: true })
  userId: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User> | null;

  @Index('idx_billing_orders_status')
  @Column({ type: 'varchar', length: 16 })
  status: OrderStatus;

  @Column({ name: 'package_id', type: 'varchar', length: 64 })
  packageId: string;

  /** Names at the time of the order, so it still reads if the catalog changes. */
  @Column({ name: 'package_name', type: 'varchar', length: 250 })
  packageName: string;

  @Column({ name: 'price_id', type: 'varchar', length: 64 })
  priceId: string;

  @Column({ type: 'simple-json' })
  addons: OrderAddon[];

  @Column({ type: 'simple-json' })
  spec: OrderSpec;

  @Column({ name: 'image_id', type: 'varchar', length: 36 })
  imageId: string;

  @Column({ name: 'image_name', type: 'varchar', length: 100 })
  imageName: string;

  @Column({ type: 'varchar', length: 63 })
  hostname: string;

  @Column({ type: 'simple-json' })
  access: OrderAccess;

  /** Per period, all lines together, as quoted at checkout. */
  @Column({ type: 'int' })
  amount: number;

  @Column({ type: 'varchar', length: 3 })
  currency: string;

  @Column({ type: 'varchar', length: 8 })
  interval: string;

  @Column({ name: 'interval_count', type: 'int' })
  intervalCount: number;

  @Column({ name: 'customer_id', type: 'varchar', length: 64, nullable: true })
  customerId: string | null;

  @Index('idx_billing_orders_checkout')
  @Column({ name: 'checkout_session_id', type: 'varchar', length: 255, nullable: true })
  checkoutSessionId: string | null;

  @Column({ name: 'checkout_url', type: 'varchar', length: 1000, nullable: true })
  checkoutUrl: string | null;

  @Column({ name: 'checkout_expires_at', type: 'datetime', precision: 3, nullable: true })
  checkoutExpiresAt: Date | null;

  @Index('idx_billing_orders_subscription')
  @Column({ name: 'subscription_id', type: 'varchar', length: 64, nullable: true })
  subscriptionId: string | null;

  /** The host it was placed on, once it was. */
  @Column({ name: 'host_id', type: 'varchar', length: 36, nullable: true })
  hostId: string | null;

  /** The addresses reserved for it on that host, primary first. */
  @Column({ type: 'simple-json' })
  addresses: string[];

  @Index('idx_billing_orders_vm')
  @Column({ name: 'vm_id', type: 'varchar', length: 36, nullable: true })
  vmId: string | null;

  @ManyToOne(() => Vm, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'vm_id' })
  vm?: Relation<Vm> | null;

  /** Why provisioning last failed. */
  @Column({ type: 'varchar', length: 1000, nullable: true })
  error: string | null;

  /** Provisioning attempts so far: the worker retries up to a limit. */
  @Column({ type: 'int', default: 0 })
  attempts: number;

  @Column({ name: 'paid_at', type: 'datetime', precision: 3, nullable: true })
  paidAt: Date | null;

  @Column({ name: 'provisioned_at', type: 'datetime', precision: 3, nullable: true })
  provisionedAt: Date | null;

  @Column({ name: 'suspended_at', type: 'datetime', precision: 3, nullable: true })
  suspendedAt: Date | null;

  /** When a cancelled order's VM is deleted. */
  @Column({ name: 'terminate_after', type: 'datetime', precision: 3, nullable: true })
  terminateAfter: Date | null;

  @Column({ name: 'terminated_at', type: 'datetime', precision: 3, nullable: true })
  terminatedAt: Date | null;

  @Index('idx_billing_orders_created')
  @Column({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;

  @Column({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date;
}

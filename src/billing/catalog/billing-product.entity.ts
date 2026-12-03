import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

export const PRODUCT_KINDS = ['package', 'addon'] as const;
/** `package`: a VM's base spec. `addon`: extra resources bought with one, a quantity of `unitSize`. */
export type ProductKind = (typeof PRODUCT_KINDS)[number];

export const ADDON_RESOURCES = ['ipv4', 'disk', 'memory', 'cores'] as const;
/** What one unit of an add-on adds: an IPv4 address, GiB of disk, MiB of memory, or cores. */
export type AddonResource = (typeof ADDON_RESOURCES)[number];

/**
 * virtman's mirror of one Stripe Product it sells: a package or an add-on.
 * Stripe is the source of truth: the specs live in the product's metadata
 * (`virtman_kind`, `cores`, `memory_mib`, …), so an edit in the Stripe
 * dashboard comes back with the next sync. Products without `virtman_kind`
 * aren't virtman's and aren't mirrored.
 */
@Entity('billing_products')
export class BillingProduct {
  /** The Stripe product id (`prod_…`). */
  @PrimaryColumn({ type: 'varchar', length: 64 })
  id: string;

  @Index('idx_billing_products_kind')
  @Column({ type: 'varchar', length: 16 })
  kind: ProductKind;

  @Column({ type: 'varchar', length: 250 })
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  /** Offered in the store. Archived products stay for the subscriptions that have them. */
  @Column({ type: 'boolean', default: true })
  active: boolean;

  /** Order in the store, lowest first. */
  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;

  // Package specs (null for add-ons).
  @Column({ type: 'int', nullable: true })
  cores: number | null;

  @Column({ name: 'memory_mib', type: 'int', nullable: true })
  memoryMib: number | null;

  @Column({ name: 'disk_gib', type: 'int', nullable: true })
  diskGib: number | null;

  /** IPv4 addresses included. */
  @Column({ type: 'int', nullable: true })
  ipv4: number | null;

  // Add-on (null for packages).
  @Column({ type: 'varchar', length: 16, nullable: true })
  resource: AddonResource | null;

  /** What one unit adds, in the resource's unit (1 address, 10 GiB, 1024 MiB, 1 core). */
  @Column({ name: 'unit_size', type: 'int', nullable: true })
  unitSize: number | null;

  /** The most units one VM can have. */
  @Column({ name: 'max_quantity', type: 'int', nullable: true })
  maxQuantity: number | null;

  @Column({ type: 'boolean', default: false })
  livemode: boolean;

  @Column({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;

  @Column({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date;

  @Column({ name: 'synced_at', type: 'datetime', precision: 3 })
  syncedAt: Date;
}

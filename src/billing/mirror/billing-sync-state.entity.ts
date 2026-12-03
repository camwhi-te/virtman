import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * Where the Stripe sync is: one row (`id = 'stripe'`). `lastEventId` is the
 * newest event already applied; the next poll asks for events after it.
 */
@Entity('billing_sync_state')
export class BillingSyncState {
  @PrimaryColumn({ type: 'varchar', length: 16 })
  id: string;

  @Column({ name: 'last_event_id', type: 'varchar', length: 64, nullable: true })
  lastEventId: string | null;

  @Column({ name: 'events_synced_at', type: 'datetime', precision: 3, nullable: true })
  eventsSyncedAt: Date | null;

  @Column({ name: 'reconciled_at', type: 'datetime', precision: 3, nullable: true })
  reconciledAt: Date | null;

  @Column({ type: 'boolean', nullable: true })
  ok: boolean | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  error: string | null;

  @Column({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date;
}

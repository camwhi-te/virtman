import { Column, Entity, JoinColumn, OneToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Host } from '../hosts/host.entity.js';

/** The last VM sync of a host: when, and whether it worked. Replaced by each sync. */
@Entity('vm_syncs')
export class VmSync {
  @PrimaryColumn({ name: 'host_id', type: 'varchar', length: 36 })
  hostId: string;

  @OneToOne(() => Host, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'host_id' })
  host?: Relation<Host>;

  @Column({ name: 'synced_at', type: 'datetime', precision: 3 })
  syncedAt: Date;

  @Column({ type: 'boolean' })
  ok: boolean;

  @Column({ type: 'varchar', length: 500, nullable: true })
  error: string | null;
}

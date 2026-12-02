import { Column, Entity, JoinColumn, OneToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Host } from '../host.entity.js';
import type { NetworkBlueprint } from './blueprint.js';

/**
 * The last scan of a host's network (interfaces, subnets, guests and their
 * addresses), as read from Proxmox. Replaced by each scan; deleted with the host.
 */
@Entity('host_networks')
export class HostNetwork {
  @PrimaryColumn({ name: 'host_id', type: 'varchar', length: 36 })
  hostId: string;

  @OneToOne(() => Host, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'host_id' })
  host?: Relation<Host>;

  @Column({ name: 'scanned_at', type: 'datetime', precision: 3 })
  scannedAt: Date;

  @Column({ type: 'simple-json' })
  blueprint: NetworkBlueprint;
}

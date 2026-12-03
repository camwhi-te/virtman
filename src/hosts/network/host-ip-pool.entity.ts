import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Host } from '../host.entity.js';

/**
 * A subnet of a host that VMs from the store get their addresses from, and
 * how they reach it: the bridge, an optional VLAN tag and the gateway.
 * Only free addresses (not used, not reserved) are handed out. Deleted with the host.
 */
@Entity('host_ip_pools')
export class HostIpPool {
  @PrimaryColumn({ name: 'host_id', type: 'varchar', length: 36 })
  hostId: string;

  /** The subnet, network form: `203.0.113.0/28`. */
  @PrimaryColumn({ type: 'varchar', length: 18 })
  cidr: string;

  @ManyToOne(() => Host, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'host_id' })
  host?: Relation<Host>;

  @Column({ type: 'varchar', length: 16 })
  bridge: string;

  @Column({ type: 'int', nullable: true })
  vlan: number | null;

  @Column({ type: 'varchar', length: 15 })
  gateway: string;

  /** Off: kept, but nothing new is placed in it. */
  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  @Column({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;

  @Column({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date;
}

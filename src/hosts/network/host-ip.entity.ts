import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Host } from '../host.entity.js';

/**
 * What virtman records about one of a host's addresses on its own account:
 * reserved (keep it off new VMs) and a note. Proxmox knows nothing of this.
 * A row exists only while there's something to record; deleted with the host.
 */
@Entity('host_ips')
export class HostIp {
  @PrimaryColumn({ name: 'host_id', type: 'varchar', length: 36 })
  hostId: string;

  /** Dotted-quad IPv4. */
  @PrimaryColumn({ type: 'varchar', length: 15 })
  address: string;

  @ManyToOne(() => Host, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'host_id' })
  host?: Relation<Host>;

  @Column({ type: 'boolean', default: false })
  reserved: boolean;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  @Column({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date;
}

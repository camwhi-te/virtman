import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * Append-only history of VMs: what virtman did to them (created, updated,
 * power actions, deleted) and what syncs found changed outside virtman
 * (discovered, changed-externally, vanished). No foreign keys, so the
 * history outlives the VM, its mirror row and the host. `assigned` records
 * a change of owner (`{ owner: { from, to } }`, emails, with the ids).
 */
@Entity('log_vms')
@Index('idx_log_vms_vm_created', ['vmId', 'createdAt'])
@Index('idx_log_vms_host_created', ['hostId', 'createdAt'])
export class LogVm {
  @PrimaryColumn({ type: 'varchar', length: 36 })
  id: string;

  @Column({ type: 'varchar', length: 40 })
  event: string;

  /** virtman's id of the VM (vms.id). */
  @Column({ name: 'vm_id', type: 'varchar', length: 36 })
  vmId: string;

  @Column({ type: 'int' })
  vmid: number;

  /** The VM's name at the time, so the row still reads after deletion. */
  @Column({ name: 'vm_name', type: 'varchar', length: 128 })
  vmName: string;

  @Column({ name: 'host_id', type: 'varchar', length: 36 })
  hostId: string;

  @Column({ name: 'host_name', type: 'varchar', length: 100 })
  hostName: string;

  @Index('idx_log_vms_actor')
  @Column({ name: 'actor_id', type: 'varchar', length: 36, nullable: true })
  actorId: string | null;

  @Column({ name: 'actor_email', type: 'varchar', length: 254, nullable: true })
  actorEmail: string | null;

  /** `admin`, `client` (the VM's owner), `cli`, or `sync` (the background worker or "Sync now"). */
  @Column({ type: 'varchar', length: 16 })
  via: string;

  /** `{ field: { from, to } }` for changes; the Proxmox task's outcome for actions. */
  @Column({ type: 'simple-json', nullable: true })
  details: Record<string, any> | null; // any: TypeORM's insert typing rejects unknown

  @Column({ type: 'varchar', length: 45, nullable: true })
  ip: string | null;

  @Column({ name: 'user_agent', type: 'varchar', length: 512, nullable: true })
  userAgent: string | null;

  @Index('idx_log_vms_created_at')
  @Column({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;
}

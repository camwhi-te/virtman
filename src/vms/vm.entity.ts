import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, Unique, type Relation } from 'typeorm';
import { Host } from '../hosts/host.entity.js';
import { User } from '../users/user.entity.js';
import type { VmNic } from './vm-config.js';

/**
 * virtman's mirror of one QEMU VM on a host. Proxmox is the source of truth:
 * rows are refreshed by every sync (the background worker, "Sync now", and
 * after each change virtman makes). Deleted with the host's record; the VM
 * itself is only destroyed through VmsService.delete().
 */
@Entity('vms')
@Unique('uq_vms_host_vmid', ['hostId', 'vmid'])
export class Vm {
  /** virtman's own id (UUID): stable across renames. */
  @PrimaryColumn({ type: 'varchar', length: 36 })
  id: string;

  @Index('idx_vms_host_id')
  @Column({ name: 'host_id', type: 'varchar', length: 36 })
  hostId: string;

  @ManyToOne(() => Host, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'host_id' })
  host?: Relation<Host>;

  /** The user whose client area lists it; null until an admin assigns one. Syncs never change it. */
  @Index('idx_vms_owner_id')
  @Column({ name: 'owner_id', type: 'varchar', length: 36, nullable: true })
  ownerId: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'owner_id' })
  owner?: Relation<User> | null;

  @Column({ type: 'int' })
  vmid: number;

  @Column({ type: 'varchar', length: 128 })
  name: string;

  /** `running`, `stopped`, `paused`, … as Proxmox reports it. */
  @Index('idx_vms_status')
  @Column({ type: 'varchar', length: 16 })
  status: string;

  @Column({ type: 'boolean', default: false })
  template: boolean;

  @Column({ type: 'int' })
  cores: number;

  @Column({ type: 'int' })
  sockets: number;

  @Column({ name: 'memory_mib', type: 'int' })
  memoryMib: number;

  /** `scsi0`, `virtio0`, … */
  @Column({ name: 'boot_disk', type: 'varchar', length: 16, nullable: true })
  bootDisk: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  storage: string | null;

  @Column({ name: 'disk_mib', type: 'int' })
  diskMib: number;

  @Column({ type: 'boolean', default: true })
  kvm: boolean;

  @Column({ type: 'varchar', length: 16, nullable: true })
  ostype: string | null;

  @Column({ type: 'boolean', default: false })
  onboot: boolean;

  @Column({ type: 'boolean', default: false })
  agent: boolean;

  @Column({ type: 'varchar', length: 255, nullable: true })
  iso: string | null;

  @Column({ name: 'cloud_init', type: 'boolean', default: false })
  cloudInit: boolean;

  @Column({ type: 'simple-json' })
  nics: VmNic[];

  @Column({ type: 'text', nullable: true })
  description: string | null;

  /** Runtime, from the last sync: seconds up, CPU use (0–1 of its cores), memory in use. */
  @Column({ type: 'int', default: 0 })
  uptime: number;

  @Column({ name: 'cpu_usage', type: 'float', default: 0 })
  cpuUsage: number;

  @Column({ name: 'memory_used_mib', type: 'int', default: 0 })
  memoryUsedMib: number;

  /**
   * Set while billing has the VM locked (unpaid or cancelled): it's stopped,
   * and its owner can't start it. virtman's own: syncs never change it.
   */
  @Column({ name: 'suspended_at', type: 'datetime', precision: 3, nullable: true })
  suspendedAt: Date | null;

  /** `unpaid` or `cancelled`. */
  @Column({ name: 'suspend_reason', type: 'varchar', length: 16, nullable: true })
  suspendReason: string | null;

  @Column({ name: 'last_synced_at', type: 'datetime', precision: 3 })
  lastSyncedAt: Date;

  @Column({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;

  @Column({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date;
}

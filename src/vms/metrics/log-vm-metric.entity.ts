import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * A running VM's resource use, sampled by the background worker every
 * VM_METRICS_INTERVAL_SECONDS (a minute by default). Append-only, no foreign
 * keys, like the other log_* tables, so it outlives the VM. Kept for
 * VM_METRICS_RAW_HOURS, by which time log_vm_metrics_hourly holds the hour.
 * Stopped VMs have no rows: a gap is time the VM wasn't running.
 */
@Entity('log_vm_metrics')
@Index('idx_log_vm_metrics_at', ['at'])
export class LogVmMetric {
  /** virtman's id of the VM (vms.id). */
  @PrimaryColumn({ name: 'vm_id', type: 'varchar', length: 36 })
  vmId: string;

  @PrimaryColumn({ type: 'datetime', precision: 3 })
  at: Date;

  @Column({ name: 'host_id', type: 'varchar', length: 36 })
  hostId: string;

  @Column({ type: 'int' })
  vmid: number;

  /** 0–1 of the VM's vCPUs. */
  @Column({ type: 'double' })
  cpu: number;

  @Column({ type: 'int' })
  cpus: number;

  @Column({ name: 'memory_used_mib', type: 'int' })
  memoryUsedMib: number;

  @Column({ name: 'memory_total_mib', type: 'int' })
  memoryTotalMib: number;

  /** Bytes per second since the previous sample; null when there's none to compare with (first sample, restart). */
  @Column({ name: 'net_in', type: 'double', nullable: true })
  netIn: number | null;

  @Column({ name: 'net_out', type: 'double', nullable: true })
  netOut: number | null;

  @Column({ name: 'disk_read', type: 'double', nullable: true })
  diskRead: number | null;

  @Column({ name: 'disk_write', type: 'double', nullable: true })
  diskWrite: number | null;
}

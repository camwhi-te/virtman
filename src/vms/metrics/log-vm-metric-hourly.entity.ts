import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * An hour of log_vm_metrics rolled up per VM: averages and peaks. Written
 * once the hour is over, kept for VM_METRICS_HOURLY_DAYS. Append-only, no
 * foreign keys. Feeds the 7-day and 30-day charts.
 */
@Entity('log_vm_metrics_hourly')
@Index('idx_log_vm_metrics_hourly_hour', ['hour'])
export class LogVmMetricHourly {
  @PrimaryColumn({ name: 'vm_id', type: 'varchar', length: 36 })
  vmId: string;

  /** The start of the hour (UTC). */
  @PrimaryColumn({ type: 'datetime', precision: 3 })
  hour: Date;

  @Column({ name: 'host_id', type: 'varchar', length: 36 })
  hostId: string;

  @Column({ type: 'int' })
  vmid: number;

  /** How many samples the hour had: 60 for a VM that ran all hour at the default interval. */
  @Column({ type: 'int' })
  samples: number;

  @Column({ type: 'int' })
  cpus: number;

  @Column({ name: 'cpu_avg', type: 'double' })
  cpuAvg: number;

  @Column({ name: 'cpu_max', type: 'double' })
  cpuMax: number;

  @Column({ name: 'memory_used_mib_avg', type: 'double' })
  memoryUsedMibAvg: number;

  @Column({ name: 'memory_used_mib_max', type: 'int' })
  memoryUsedMibMax: number;

  @Column({ name: 'memory_total_mib', type: 'int' })
  memoryTotalMib: number;

  @Column({ name: 'net_in_avg', type: 'double', nullable: true })
  netInAvg: number | null;

  @Column({ name: 'net_in_max', type: 'double', nullable: true })
  netInMax: number | null;

  @Column({ name: 'net_out_avg', type: 'double', nullable: true })
  netOutAvg: number | null;

  @Column({ name: 'net_out_max', type: 'double', nullable: true })
  netOutMax: number | null;

  @Column({ name: 'disk_read_avg', type: 'double', nullable: true })
  diskReadAvg: number | null;

  @Column({ name: 'disk_read_max', type: 'double', nullable: true })
  diskReadMax: number | null;

  @Column({ name: 'disk_write_avg', type: 'double', nullable: true })
  diskWriteAvg: number | null;

  @Column({ name: 'disk_write_max', type: 'double', nullable: true })
  diskWriteMax: number | null;
}

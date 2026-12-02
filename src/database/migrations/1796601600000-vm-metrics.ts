import { Table, TableIndex, type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * VM resource use: one-minute samples (`log_vm_metrics`) and their hourly
 * rollups (`log_vm_metrics_hourly`). No foreign keys, like the other log_*
 * tables. Portable Table API.
 */
export class VmMetrics1796601600000 implements MigrationInterface {
  name = 'VmMetrics1796601600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const datetime = { type: 'datetime', precision: 3 } as const;
    const vm = [
      { name: 'vm_id', type: 'varchar', length: '36', isPrimary: true },
    ];
    const owner = [
      { name: 'host_id', type: 'varchar', length: '36' },
      { name: 'vmid', type: 'int' },
    ];
    const rate = (name: string) => ({ name, type: 'double', isNullable: true });

    await queryRunner.createTable(
      new Table({
        name: 'log_vm_metrics',
        columns: [
          ...vm,
          { name: 'at', ...datetime, isPrimary: true },
          ...owner,
          { name: 'cpu', type: 'double' },
          { name: 'cpus', type: 'int' },
          { name: 'memory_used_mib', type: 'int' },
          { name: 'memory_total_mib', type: 'int' },
          rate('net_in'),
          rate('net_out'),
          rate('disk_read'),
          rate('disk_write'),
        ],
        indices: [new TableIndex({ name: 'idx_log_vm_metrics_at', columnNames: ['at'] })],
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: 'log_vm_metrics_hourly',
        columns: [
          ...vm,
          { name: 'hour', ...datetime, isPrimary: true },
          ...owner,
          { name: 'samples', type: 'int' },
          { name: 'cpus', type: 'int' },
          { name: 'cpu_avg', type: 'double' },
          { name: 'cpu_max', type: 'double' },
          { name: 'memory_used_mib_avg', type: 'double' },
          { name: 'memory_used_mib_max', type: 'int' },
          { name: 'memory_total_mib', type: 'int' },
          rate('net_in_avg'),
          rate('net_in_max'),
          rate('net_out_avg'),
          rate('net_out_max'),
          rate('disk_read_avg'),
          rate('disk_read_max'),
          rate('disk_write_avg'),
          rate('disk_write_max'),
        ],
        indices: [new TableIndex({ name: 'idx_log_vm_metrics_hourly_hour', columnNames: ['hour'] })],
      }),
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable('log_vm_metrics_hourly');
    await queryRunner.dropTable('log_vm_metrics');
  }
}

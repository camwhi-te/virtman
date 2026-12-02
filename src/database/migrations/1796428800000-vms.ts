import { Table, TableForeignKey, TableIndex, TableUnique, type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * virtman's mirror of each host's QEMU VMs (`vms`), each host's last VM sync
 * (`vm_syncs`), and the VM history (`log_vms`, no foreign keys so it
 * outlives everything). Portable Table API.
 */
export class Vms1796428800000 implements MigrationInterface {
  name = 'Vms1796428800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const datetime = { type: 'datetime', precision: 3 } as const;
    const hostFk = (name: string) =>
      new TableForeignKey({
        name,
        columnNames: ['host_id'],
        referencedTableName: 'hosts',
        referencedColumnNames: ['id'],
        onDelete: 'CASCADE',
      });

    await queryRunner.createTable(
      new Table({
        name: 'vms',
        columns: [
          { name: 'id', type: 'varchar', length: '36', isPrimary: true },
          { name: 'host_id', type: 'varchar', length: '36' },
          { name: 'vmid', type: 'int' },
          { name: 'name', type: 'varchar', length: '128' },
          { name: 'status', type: 'varchar', length: '16' },
          { name: 'template', type: 'boolean', default: 0 },
          { name: 'cores', type: 'int' },
          { name: 'sockets', type: 'int' },
          { name: 'memory_mib', type: 'int' },
          { name: 'boot_disk', type: 'varchar', length: '16', isNullable: true },
          { name: 'storage', type: 'varchar', length: '64', isNullable: true },
          { name: 'disk_mib', type: 'int' },
          { name: 'kvm', type: 'boolean', default: 1 },
          { name: 'ostype', type: 'varchar', length: '16', isNullable: true },
          { name: 'onboot', type: 'boolean', default: 0 },
          { name: 'agent', type: 'boolean', default: 0 },
          { name: 'iso', type: 'varchar', length: '255', isNullable: true },
          { name: 'cloud_init', type: 'boolean', default: 0 },
          { name: 'nics', type: 'text' },
          { name: 'description', type: 'text', isNullable: true },
          { name: 'uptime', type: 'int', default: 0 },
          { name: 'cpu_usage', type: 'float', default: 0 },
          { name: 'memory_used_mib', type: 'int', default: 0 },
          { name: 'last_synced_at', ...datetime },
          { name: 'created_at', ...datetime },
          { name: 'updated_at', ...datetime },
        ],
        uniques: [new TableUnique({ name: 'uq_vms_host_vmid', columnNames: ['host_id', 'vmid'] })],
        indices: [
          new TableIndex({ name: 'idx_vms_host_id', columnNames: ['host_id'] }),
          new TableIndex({ name: 'idx_vms_status', columnNames: ['status'] }),
        ],
        foreignKeys: [hostFk('fk_vms_host_id')],
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: 'vm_syncs',
        columns: [
          { name: 'host_id', type: 'varchar', length: '36', isPrimary: true },
          { name: 'synced_at', ...datetime },
          { name: 'ok', type: 'boolean' },
          { name: 'error', type: 'varchar', length: '500', isNullable: true },
        ],
        foreignKeys: [hostFk('fk_vm_syncs_host_id')],
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: 'log_vms',
        columns: [
          { name: 'id', type: 'varchar', length: '36', isPrimary: true },
          { name: 'event', type: 'varchar', length: '40' },
          { name: 'vm_id', type: 'varchar', length: '36' },
          { name: 'vmid', type: 'int' },
          { name: 'vm_name', type: 'varchar', length: '128' },
          { name: 'host_id', type: 'varchar', length: '36' },
          { name: 'host_name', type: 'varchar', length: '100' },
          { name: 'actor_id', type: 'varchar', length: '36', isNullable: true },
          { name: 'actor_email', type: 'varchar', length: '254', isNullable: true },
          { name: 'via', type: 'varchar', length: '16' },
          { name: 'details', type: 'text', isNullable: true },
          { name: 'ip', type: 'varchar', length: '45', isNullable: true },
          { name: 'user_agent', type: 'varchar', length: '512', isNullable: true },
          { name: 'created_at', ...datetime },
        ],
        indices: [
          new TableIndex({ name: 'idx_log_vms_vm_created', columnNames: ['vm_id', 'created_at'] }),
          new TableIndex({ name: 'idx_log_vms_host_created', columnNames: ['host_id', 'created_at'] }),
          new TableIndex({ name: 'idx_log_vms_actor', columnNames: ['actor_id'] }),
          new TableIndex({ name: 'idx_log_vms_created_at', columnNames: ['created_at'] }),
        ],
      }),
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable('log_vms');
    await queryRunner.dropTable('vm_syncs');
    await queryRunner.dropTable('vms');
  }
}

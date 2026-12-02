import { Table, TableForeignKey, type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * A host's last network scan (`host_networks`) and virtman's own notes on its
 * addresses (`host_ips`). Both go with the host. Portable Table API.
 */
export class HostNetwork1796342400000 implements MigrationInterface {
  name = 'HostNetwork1796342400000';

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
        name: 'host_networks',
        columns: [
          { name: 'host_id', type: 'varchar', length: '36', isPrimary: true },
          { name: 'scanned_at', ...datetime },
          // simple-json: MySQL TEXT holds 64 KB, not enough for a busy node.
          { name: 'blueprint', type: queryRunner.connection.options.type === 'mysql' ? 'mediumtext' : 'text' },
        ],
        foreignKeys: [hostFk('fk_host_networks_host_id')],
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: 'host_ips',
        columns: [
          { name: 'host_id', type: 'varchar', length: '36', isPrimary: true },
          { name: 'address', type: 'varchar', length: '15', isPrimary: true },
          { name: 'reserved', type: 'boolean', default: 0 },
          { name: 'note', type: 'varchar', length: '500', isNullable: true },
          { name: 'updated_at', ...datetime },
        ],
        foreignKeys: [hostFk('fk_host_ips_host_id')],
      }),
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable('host_ips');
    await queryRunner.dropTable('host_networks');
  }
}

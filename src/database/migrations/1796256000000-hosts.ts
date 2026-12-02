import { Table, TableForeignKey, TableIndex, type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Proxmox hosts, their tags, and the `log_hosts` history. Portable Table API,
 * like the earlier migrations, so it runs on SQLite and MySQL.
 */
export class Hosts1796256000000 implements MigrationInterface {
  name = 'Hosts1796256000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const datetime = { type: 'datetime', precision: 3 } as const;

    await queryRunner.createTable(
      new Table({
        name: 'hosts',
        columns: [
          { name: 'id', type: 'varchar', length: '36', isPrimary: true },
          { name: 'name', type: 'varchar', length: '100', isUnique: true },
          { name: 'url', type: 'varchar', length: '300' },
          { name: 'token_id', type: 'varchar', length: '200' },
          { name: 'token_secret', type: 'text' },
          { name: 'fingerprint', type: 'varchar', length: '95', isNullable: true },
          { name: 'enabled', type: 'boolean', default: 1 },
          { name: 'notes', type: 'text', isNullable: true },
          { name: 'last_check_at', ...datetime, isNullable: true },
          { name: 'last_check_ok', type: 'boolean', isNullable: true },
          { name: 'last_check_code', type: 'varchar', length: '40', isNullable: true },
          { name: 'last_check_error', type: 'varchar', length: '500', isNullable: true },
          { name: 'pve_version', type: 'varchar', length: '50', isNullable: true },
          { name: 'node_name', type: 'varchar', length: '100', isNullable: true },
          { name: 'cluster_name', type: 'varchar', length: '100', isNullable: true },
          { name: 'created_at', ...datetime },
          { name: 'updated_at', ...datetime },
        ],
        indices: [
          new TableIndex({ name: 'idx_hosts_enabled', columnNames: ['enabled'] }),
          new TableIndex({ name: 'idx_hosts_created_at', columnNames: ['created_at'] }),
        ],
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: 'host_tags',
        columns: [
          { name: 'host_id', type: 'varchar', length: '36', isPrimary: true },
          { name: 'tag', type: 'varchar', length: '64', isPrimary: true },
        ],
        foreignKeys: [
          new TableForeignKey({
            name: 'fk_host_tags_host_id',
            columnNames: ['host_id'],
            referencedTableName: 'hosts',
            referencedColumnNames: ['id'],
            onDelete: 'CASCADE',
          }),
        ],
        indices: [new TableIndex({ name: 'idx_host_tags_tag', columnNames: ['tag'] })],
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: 'log_hosts',
        columns: [
          { name: 'id', type: 'varchar', length: '36', isPrimary: true },
          { name: 'event', type: 'varchar', length: '40' },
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
          new TableIndex({ name: 'idx_log_hosts_host_created', columnNames: ['host_id', 'created_at'] }),
          new TableIndex({ name: 'idx_log_hosts_actor', columnNames: ['actor_id'] }),
          new TableIndex({ name: 'idx_log_hosts_created_at', columnNames: ['created_at'] }),
        ],
      }),
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable('log_hosts');
    await queryRunner.dropTable('host_tags');
    await queryRunner.dropTable('hosts');
  }
}

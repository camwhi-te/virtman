import { Table, TableForeignKey, TableIndex, type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Written with TypeORM's Table API rather than raw SQL, so the same migration
 * runs on SQLite (development) and MySQL (production).
 */
export class InitialAuth1796083200000 implements MigrationInterface {
  name = 'InitialAuth1796083200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const datetime = { type: 'datetime', precision: 3 } as const;

    await queryRunner.createTable(
      new Table({
        name: 'users',
        columns: [
          { name: 'id', type: 'varchar', length: '36', isPrimary: true },
          { name: 'email', type: 'varchar', length: '254', isUnique: true },
          { name: 'password_hash', type: 'varchar', length: '255', isNullable: true },
          { name: 'email_verified_at', ...datetime, isNullable: true },
          { name: 'created_at', ...datetime },
          { name: 'updated_at', ...datetime },
        ],
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: 'sessions',
        columns: [
          { name: 'id', type: 'varchar', length: '128', isPrimary: true },
          { name: 'user_id', type: 'varchar', length: '36' },
          { name: 'created_at', ...datetime },
          { name: 'expires_at', ...datetime },
          { name: 'last_active_at', ...datetime },
          { name: 'mfa', type: 'varchar', length: '16', isNullable: true },
          { name: 'metadata', type: 'text', isNullable: true },
        ],
        foreignKeys: [
          new TableForeignKey({
            name: 'fk_sessions_user_id',
            columnNames: ['user_id'],
            referencedTableName: 'users',
            referencedColumnNames: ['id'],
            onDelete: 'CASCADE',
          }),
        ],
        indices: [
          new TableIndex({ name: 'idx_sessions_user_id', columnNames: ['user_id'] }),
          new TableIndex({ name: 'idx_sessions_expires_at', columnNames: ['expires_at'] }),
        ],
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: 'log_sessions',
        columns: [
          { name: 'id', type: 'varchar', length: '36', isPrimary: true },
          { name: 'event', type: 'varchar', length: '40' },
          { name: 'user_id', type: 'varchar', length: '36', isNullable: true },
          { name: 'email', type: 'varchar', length: '254', isNullable: true },
          { name: 'session_id', type: 'varchar', length: '128', isNullable: true },
          { name: 'method', type: 'varchar', length: '40', isNullable: true },
          { name: 'reason', type: 'varchar', length: '64', isNullable: true },
          { name: 'ip', type: 'varchar', length: '45', isNullable: true },
          { name: 'user_agent', type: 'varchar', length: '512', isNullable: true },
          { name: 'details', type: 'text', isNullable: true },
          { name: 'created_at', ...datetime },
        ],
        indices: [
          new TableIndex({ name: 'idx_log_sessions_user_created', columnNames: ['user_id', 'created_at'] }),
          new TableIndex({ name: 'idx_log_sessions_email', columnNames: ['email'] }),
          new TableIndex({ name: 'idx_log_sessions_created_at', columnNames: ['created_at'] }),
        ],
      }),
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable('log_sessions');
    await queryRunner.dropTable('sessions');
    await queryRunner.dropTable('users');
  }
}

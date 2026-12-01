import { Table, TableColumn, TableIndex, type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Roles (RBAC) and disabled accounts on `users`, and the `log_users` history.
 * Portable Table API, like the initial migration, so it runs on SQLite and MySQL.
 */
export class UserRoles1796169600000 implements MigrationInterface {
  name = 'UserRoles1796169600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const datetime = { type: 'datetime', precision: 3 } as const;

    await queryRunner.addColumns('users', [
      new TableColumn({ name: 'role', type: 'varchar', length: '16', default: "'user'" }),
      new TableColumn({ name: 'disabled_at', ...datetime, isNullable: true }),
    ]);
    await queryRunner.createIndices('users', [
      new TableIndex({ name: 'idx_users_role', columnNames: ['role'] }),
      new TableIndex({ name: 'idx_users_created_at', columnNames: ['created_at'] }),
    ]);

    await queryRunner.createTable(
      new Table({
        name: 'log_users',
        columns: [
          { name: 'id', type: 'varchar', length: '36', isPrimary: true },
          { name: 'event', type: 'varchar', length: '40' },
          { name: 'user_id', type: 'varchar', length: '36' },
          { name: 'email', type: 'varchar', length: '254' },
          { name: 'actor_id', type: 'varchar', length: '36', isNullable: true },
          { name: 'actor_email', type: 'varchar', length: '254', isNullable: true },
          { name: 'via', type: 'varchar', length: '16' },
          { name: 'details', type: 'text', isNullable: true },
          { name: 'ip', type: 'varchar', length: '45', isNullable: true },
          { name: 'user_agent', type: 'varchar', length: '512', isNullable: true },
          { name: 'created_at', ...datetime },
        ],
        indices: [
          new TableIndex({ name: 'idx_log_users_user_created', columnNames: ['user_id', 'created_at'] }),
          new TableIndex({ name: 'idx_log_users_actor', columnNames: ['actor_id'] }),
          new TableIndex({ name: 'idx_log_users_created_at', columnNames: ['created_at'] }),
        ],
      }),
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable('log_users');
    await queryRunner.dropIndex('users', 'idx_users_created_at');
    await queryRunner.dropIndex('users', 'idx_users_role');
    await queryRunner.dropColumn('users', 'disabled_at');
    await queryRunner.dropColumn('users', 'role');
  }
}

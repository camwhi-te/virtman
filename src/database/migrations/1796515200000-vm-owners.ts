import { TableColumn, TableForeignKey, TableIndex, type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Who each VM belongs to: `vms.owner_id`, the user whose client area lists
 * it. Null for VMs nobody has been given yet (a sync discovers VMs without an
 * owner). Deleting the user unassigns their VMs: the VM itself stays.
 */
export class VmOwners1796515200000 implements MigrationInterface {
  name = 'VmOwners1796515200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.addColumn('vms', new TableColumn({ name: 'owner_id', type: 'varchar', length: '36', isNullable: true }));
    await queryRunner.createIndex('vms', new TableIndex({ name: 'idx_vms_owner_id', columnNames: ['owner_id'] }));
    await queryRunner.createForeignKey(
      'vms',
      new TableForeignKey({
        name: 'fk_vms_owner_id',
        columnNames: ['owner_id'],
        referencedTableName: 'users',
        referencedColumnNames: ['id'],
        onDelete: 'SET NULL',
      }),
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropForeignKey('vms', 'fk_vms_owner_id');
    await queryRunner.dropIndex('vms', 'idx_vms_owner_id');
    await queryRunner.dropColumn('vms', 'owner_id');
  }
}

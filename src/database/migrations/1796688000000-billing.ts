import { Table, TableColumn, TableForeignKey, TableIndex, type MigrationInterface, type QueryRunner } from 'typeorm';

/**
 * Billing: the catalog (Stripe products and prices virtman sells, and OS
 * images to clone), the mirror of Stripe's customers, subscriptions,
 * invoices and payments, the store's orders, the sync's position, each
 * host's IP pools for new VMs, VM suspension, and `log_billing`.
 * Portable Table API.
 */
export class Billing1796688000000 implements MigrationInterface {
  name = 'Billing1796688000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const datetime = { type: 'datetime', precision: 3 } as const;
    const nullableDatetime = { ...datetime, isNullable: true } as const;
    const id = (length = '64') => ({ name: 'id', type: 'varchar', length, isPrimary: true });
    const str = (name: string, length: string, isNullable = false) => ({ name, type: 'varchar', length, isNullable });
    const int = (name: string, isNullable = false) => ({ name, type: 'int', isNullable });
    const bool = (name: string, value: boolean) => ({ name, type: 'boolean', default: value ? 1 : 0 });
    const json = (name: string) => ({ name, type: 'text' });
    const fk = (name: string, column: string, table: string, onDelete: 'CASCADE' | 'SET NULL') =>
      new TableForeignKey({ name, columnNames: [column], referencedTableName: table, referencedColumnNames: ['id'], onDelete });
    const index = (name: string, ...columnNames: string[]) => new TableIndex({ name, columnNames });

    await queryRunner.createTable(
      new Table({
        name: 'billing_products',
        columns: [
          id(),
          str('kind', '16'),
          str('name', '250'),
          { name: 'description', type: 'text', isNullable: true },
          bool('active', true),
          { name: 'sort_order', type: 'int', default: 0 },
          int('cores', true),
          int('memory_mib', true),
          int('disk_gib', true),
          int('ipv4', true),
          str('resource', '16', true),
          int('unit_size', true),
          int('max_quantity', true),
          bool('livemode', false),
          { name: 'created_at', ...datetime },
          { name: 'updated_at', ...datetime },
          { name: 'synced_at', ...datetime },
        ],
        indices: [index('idx_billing_products_kind', 'kind')],
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: 'billing_prices',
        columns: [
          id(),
          str('product_id', '64'),
          int('unit_amount'),
          str('currency', '3'),
          str('interval', '8'),
          int('interval_count'),
          bool('active', true),
          bool('livemode', false),
          { name: 'created_at', ...datetime },
          { name: 'synced_at', ...datetime },
        ],
        indices: [index('idx_billing_prices_product', 'product_id', 'active')],
        foreignKeys: [fk('fk_billing_prices_product_id', 'product_id', 'billing_products', 'CASCADE')],
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: 'os_images',
        columns: [
          id('36'),
          { ...str('name', '100'), isUnique: true },
          str('family', '16'),
          str('default_user', '32'),
          bool('active', true),
          { name: 'sort_order', type: 'int', default: 0 },
          { name: 'created_at', ...datetime },
          { name: 'updated_at', ...datetime },
        ],
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: 'os_image_templates',
        columns: [
          { name: 'image_id', type: 'varchar', length: '36', isPrimary: true },
          { name: 'host_id', type: 'varchar', length: '36', isPrimary: true },
          int('vmid'),
          str('storage', '64', true),
        ],
        foreignKeys: [
          fk('fk_os_image_templates_image_id', 'image_id', 'os_images', 'CASCADE'),
          fk('fk_os_image_templates_host_id', 'host_id', 'hosts', 'CASCADE'),
        ],
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: 'billing_customers',
        columns: [
          id(),
          str('user_id', '36', true),
          str('email', '254', true),
          str('name', '256', true),
          str('currency', '3', true),
          { name: 'balance', type: 'int', default: 0 },
          bool('delinquent', false),
          bool('deleted', false),
          bool('livemode', false),
          { name: 'created_at', ...datetime },
          { name: 'synced_at', ...datetime },
        ],
        indices: [index('idx_billing_customers_user', 'user_id')],
        foreignKeys: [fk('fk_billing_customers_user_id', 'user_id', 'users', 'SET NULL')],
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: 'billing_subscriptions',
        columns: [
          id(),
          str('customer_id', '64'),
          str('user_id', '36', true),
          str('order_id', '36', true),
          str('status', '24'),
          str('description', '500', true),
          str('currency', '3'),
          int('amount'),
          str('interval', '8', true),
          int('interval_count', true),
          json('lines'),
          { name: 'current_period_start', ...nullableDatetime },
          { name: 'current_period_end', ...nullableDatetime },
          bool('cancel_at_period_end', false),
          { name: 'cancel_at', ...nullableDatetime },
          { name: 'canceled_at', ...nullableDatetime },
          { name: 'ended_at', ...nullableDatetime },
          str('latest_invoice_id', '64', true),
          bool('livemode', false),
          { name: 'created_at', ...datetime },
          { name: 'synced_at', ...datetime },
        ],
        indices: [
          index('idx_billing_subscriptions_customer', 'customer_id'),
          index('idx_billing_subscriptions_user', 'user_id'),
          index('idx_billing_subscriptions_order', 'order_id'),
          index('idx_billing_subscriptions_status', 'status'),
          index('idx_billing_subscriptions_created', 'created_at'),
        ],
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: 'billing_invoices',
        columns: [
          id(),
          str('customer_id', '64', true),
          str('user_id', '36', true),
          str('subscription_id', '64', true),
          str('number', '64', true),
          str('status', '16', true),
          str('billing_reason', '32', true),
          str('currency', '3'),
          int('total'),
          int('amount_due'),
          int('amount_paid'),
          int('amount_remaining'),
          str('customer_email', '254', true),
          str('hosted_invoice_url', '1000', true),
          str('invoice_pdf', '1000', true),
          json('lines'),
          json('payment_intent_ids'),
          { name: 'period_start', ...nullableDatetime },
          { name: 'period_end', ...nullableDatetime },
          { name: 'due_date', ...nullableDatetime },
          { name: 'paid_at', ...nullableDatetime },
          bool('livemode', false),
          { name: 'created_at', ...datetime },
          { name: 'synced_at', ...datetime },
        ],
        indices: [
          index('idx_billing_invoices_customer', 'customer_id'),
          index('idx_billing_invoices_user', 'user_id'),
          index('idx_billing_invoices_subscription', 'subscription_id'),
          index('idx_billing_invoices_status', 'status'),
          index('idx_billing_invoices_created', 'created_at'),
        ],
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: 'billing_payments',
        columns: [
          id(),
          str('customer_id', '64', true),
          str('user_id', '36', true),
          str('invoice_id', '64', true),
          str('payment_intent_id', '64', true),
          str('status', '16'),
          int('amount'),
          { name: 'amount_refunded', type: 'int', default: 0 },
          bool('refunded', false),
          str('currency', '3'),
          str('description', '500', true),
          str('method_brand', '32', true),
          str('method_last4', '4', true),
          str('failure_message', '500', true),
          str('receipt_url', '1000', true),
          bool('livemode', false),
          { name: 'created_at', ...datetime },
          { name: 'synced_at', ...datetime },
        ],
        indices: [
          index('idx_billing_payments_customer', 'customer_id'),
          index('idx_billing_payments_user', 'user_id'),
          index('idx_billing_payments_invoice', 'invoice_id'),
          index('idx_billing_payments_status', 'status'),
          index('idx_billing_payments_created', 'created_at'),
        ],
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: 'billing_orders',
        columns: [
          id('36'),
          str('user_id', '36', true),
          str('status', '16'),
          str('package_id', '64'),
          str('package_name', '250'),
          str('price_id', '64'),
          json('addons'),
          json('spec'),
          str('image_id', '36'),
          str('image_name', '100'),
          str('hostname', '63'),
          json('access'),
          int('amount'),
          str('currency', '3'),
          str('interval', '8'),
          int('interval_count'),
          str('customer_id', '64', true),
          str('checkout_session_id', '255', true),
          str('checkout_url', '1000', true),
          { name: 'checkout_expires_at', ...nullableDatetime },
          str('subscription_id', '64', true),
          str('host_id', '36', true),
          json('addresses'),
          str('vm_id', '36', true),
          str('error', '1000', true),
          { name: 'attempts', type: 'int', default: 0 },
          { name: 'paid_at', ...nullableDatetime },
          { name: 'provisioned_at', ...nullableDatetime },
          { name: 'suspended_at', ...nullableDatetime },
          { name: 'terminate_after', ...nullableDatetime },
          { name: 'terminated_at', ...nullableDatetime },
          { name: 'created_at', ...datetime },
          { name: 'updated_at', ...datetime },
        ],
        indices: [
          index('idx_billing_orders_user', 'user_id'),
          index('idx_billing_orders_status', 'status'),
          index('idx_billing_orders_checkout', 'checkout_session_id'),
          index('idx_billing_orders_subscription', 'subscription_id'),
          index('idx_billing_orders_vm', 'vm_id'),
          index('idx_billing_orders_created', 'created_at'),
        ],
        foreignKeys: [
          fk('fk_billing_orders_user_id', 'user_id', 'users', 'SET NULL'),
          fk('fk_billing_orders_vm_id', 'vm_id', 'vms', 'SET NULL'),
        ],
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: 'billing_sync_state',
        columns: [
          id('16'),
          str('last_event_id', '64', true),
          { name: 'events_synced_at', ...nullableDatetime },
          { name: 'reconciled_at', ...nullableDatetime },
          { name: 'ok', type: 'boolean', isNullable: true },
          str('error', '500', true),
          { name: 'updated_at', ...datetime },
        ],
      }),
    );

    await queryRunner.createTable(
      new Table({
        name: 'host_ip_pools',
        columns: [
          { name: 'host_id', type: 'varchar', length: '36', isPrimary: true },
          { name: 'cidr', type: 'varchar', length: '18', isPrimary: true },
          str('bridge', '16'),
          int('vlan', true),
          str('gateway', '15'),
          bool('enabled', true),
          { name: 'created_at', ...datetime },
          { name: 'updated_at', ...datetime },
        ],
        foreignKeys: [fk('fk_host_ip_pools_host_id', 'host_id', 'hosts', 'CASCADE')],
      }),
    );

    await queryRunner.addColumns('vms', [
      new TableColumn({ name: 'suspended_at', ...nullableDatetime }),
      new TableColumn({ name: 'suspend_reason', type: 'varchar', length: '16', isNullable: true }),
    ]);

    await queryRunner.createTable(
      new Table({
        name: 'log_billing',
        columns: [
          id('36'),
          str('event', '48'),
          str('subject_type', '16'),
          str('subject_id', '64', true),
          str('user_id', '36', true),
          str('actor_id', '36', true),
          str('actor_email', '254', true),
          str('via', '16'),
          { name: 'details', type: 'text', isNullable: true },
          str('ip', '45', true),
          str('user_agent', '512', true),
          { name: 'created_at', ...datetime },
        ],
        indices: [
          index('idx_log_billing_subject', 'subject_type', 'subject_id', 'created_at'),
          index('idx_log_billing_user', 'user_id', 'created_at'),
          index('idx_log_billing_created_at', 'created_at'),
        ],
      }),
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable('log_billing');
    await queryRunner.dropColumn('vms', 'suspend_reason');
    await queryRunner.dropColumn('vms', 'suspended_at');
    for (const table of [
      'host_ip_pools', 'billing_sync_state', 'billing_orders', 'billing_payments', 'billing_invoices',
      'billing_subscriptions', 'billing_customers', 'os_image_templates', 'os_images', 'billing_prices', 'billing_products',
    ]) {
      await queryRunner.dropTable(table);
    }
  }
}

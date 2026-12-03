import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DataSourceOptions } from 'typeorm';
import type { Env } from '../config/env.js';
import { LogSession } from '../auth/log-session.entity.js';
import { HostTag } from '../hosts/host-tag.entity.js';
import { Host } from '../hosts/host.entity.js';
import { LogHost } from '../hosts/log-host.entity.js';
import { HostIp } from '../hosts/network/host-ip.entity.js';
import { HostNetwork } from '../hosts/network/host-network.entity.js';
import { Session } from '../auth/session.entity.js';
import { LogVm } from '../vms/log-vm.entity.js';
import { VmSync } from '../vms/vm-sync.entity.js';
import { Vm } from '../vms/vm.entity.js';
import { LogVmMetricHourly } from '../vms/metrics/log-vm-metric-hourly.entity.js';
import { LogVmMetric } from '../vms/metrics/log-vm-metric.entity.js';
import { LogUser } from '../users/log-user.entity.js';
import { User } from '../users/user.entity.js';
import { InitialAuth1796083200000 } from './migrations/1796083200000-initial-auth.js';
import { UserRoles1796169600000 } from './migrations/1796169600000-user-roles.js';
import { Hosts1796256000000 } from './migrations/1796256000000-hosts.js';
import { HostNetwork1796342400000 } from './migrations/1796342400000-host-network.js';
import { Vms1796428800000 } from './migrations/1796428800000-vms.js';
import { VmOwners1796515200000 } from './migrations/1796515200000-vm-owners.js';
import { VmMetrics1796601600000 } from './migrations/1796601600000-vm-metrics.js';
import { Billing1796688000000 } from './migrations/1796688000000-billing.js';
import { BillingPrice } from '../billing/catalog/billing-price.entity.js';
import { BillingProduct } from '../billing/catalog/billing-product.entity.js';
import { OsImage, OsImageTemplate } from '../billing/catalog/os-image.entity.js';
import { LogBilling } from '../billing/log-billing.entity.js';
import { BillingCustomer } from '../billing/mirror/billing-customer.entity.js';
import { BillingInvoice } from '../billing/mirror/billing-invoice.entity.js';
import { BillingPayment } from '../billing/mirror/billing-payment.entity.js';
import { BillingSubscription } from '../billing/mirror/billing-subscription.entity.js';
import { BillingSyncState } from '../billing/mirror/billing-sync-state.entity.js';
import { BillingOrder } from '../billing/orders/billing-order.entity.js';
import { HostIpPool } from '../hosts/network/host-ip-pool.entity.js';

export const entities = [User, Session, LogSession, LogUser, Host, HostTag, LogHost, HostNetwork, HostIp, Vm, VmSync, LogVm, LogVmMetric, LogVmMetricHourly,
  BillingProduct, BillingPrice, OsImage, OsImageTemplate, BillingCustomer, BillingSubscription, BillingInvoice, BillingPayment,
  BillingOrder, BillingSyncState, HostIpPool, LogBilling];
export const migrations = [InitialAuth1796083200000, UserRoles1796169600000, Hosts1796256000000, HostNetwork1796342400000, Vms1796428800000, VmOwners1796515200000, VmMetrics1796601600000, Billing1796688000000];

/**
 * One definition for both databases: the entities and migrations are written
 * with portable column types, so only the connection differs.
 * Used by the Nest app and by the TypeORM CLI (src/database/data-source.ts).
 */
export function dataSourceOptions(
  env: Pick<Env, 'DB_TYPE' | 'DB_SQLITE_PATH' | 'DB_MYSQL_URL'>,
): DataSourceOptions {
  const common = {
    entities,
    migrations,
    migrationsRun: true, // apply pending migrations at startup
    synchronize: false, // schema changes go through migrations only
  } as const;

  if (env.DB_TYPE === 'mysql') {
    return {
      ...common,
      type: 'mysql',
      url: env.DB_MYSQL_URL,
      timezone: 'Z', // read and write DATETIME columns as UTC
      charset: 'utf8mb4_unicode_ci',
    };
  }

  if (env.DB_SQLITE_PATH !== ':memory:') {
    mkdirSync(dirname(env.DB_SQLITE_PATH), { recursive: true });
  }
  return {
    ...common,
    type: 'better-sqlite3',
    database: env.DB_SQLITE_PATH,
    // Foreign keys are off by default in SQLite; ON DELETE CASCADE needs them.
    prepareDatabase: (db: { pragma(source: string): unknown }) => {
      db.pragma('foreign_keys = ON');
      db.pragma('journal_mode = WAL');
    },
  };
}

import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module.js';
import { HostsModule } from '../hosts/hosts.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { AdminPolicy } from './admin.policy.js';
import { AdminBillingController } from './billing/admin-billing.controller.js';
import { AdminHostNetworkController } from './hosts/admin-host-network.controller.js';
import { AdminHostsController } from './hosts/admin-hosts.controller.js';
import { AdminUsersController } from './users/admin-users.controller.js';
import { VmsModule } from '../vms/vms.module.js';
import { VmMetricsModule } from '../vms/metrics/vm-metrics.module.js';
import { AdminVmsController } from './vms/admin-vms.controller.js';

/** Everything under /api/admin: admins only (AdminPolicy). */
@Module({
  imports: [AccountsModule, HostsModule, VmsModule, VmMetricsModule, BillingModule],
  controllers: [AdminUsersController, AdminHostsController, AdminHostNetworkController, AdminVmsController, AdminBillingController],
  providers: [AdminPolicy],
})
export class AdminModule {}

import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module.js';
import { HostsModule } from '../hosts/hosts.module.js';
import { AdminPolicy } from './admin.policy.js';
import { AdminHostNetworkController } from './hosts/admin-host-network.controller.js';
import { AdminHostsController } from './hosts/admin-hosts.controller.js';
import { AdminUsersController } from './users/admin-users.controller.js';
import { VmsModule } from '../vms/vms.module.js';
import { AdminVmsController } from './vms/admin-vms.controller.js';

/** Everything under /api/admin: admins only (AdminPolicy). */
@Module({
  imports: [AccountsModule, HostsModule, VmsModule],
  controllers: [AdminUsersController, AdminHostsController, AdminHostNetworkController, AdminVmsController],
  providers: [AdminPolicy],
})
export class AdminModule {}

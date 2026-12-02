import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module.js';
import { HostsModule } from '../hosts/hosts.module.js';
import { AdminPolicy } from './admin.policy.js';
import { AdminHostsController } from './hosts/admin-hosts.controller.js';
import { AdminUsersController } from './users/admin-users.controller.js';

/** Everything under /api/admin: admins only (AdminPolicy). */
@Module({
  imports: [AccountsModule, HostsModule],
  controllers: [AdminUsersController, AdminHostsController],
  providers: [AdminPolicy],
})
export class AdminModule {}

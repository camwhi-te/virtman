import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module.js';
import { AdminPolicy } from './admin.policy.js';
import { AdminUsersController } from './users/admin-users.controller.js';

/** Everything under /api/admin: admins only (AdminPolicy). */
@Module({
  imports: [AccountsModule],
  controllers: [AdminUsersController],
  providers: [AdminPolicy],
})
export class AdminModule {}

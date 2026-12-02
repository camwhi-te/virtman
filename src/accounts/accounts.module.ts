import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { UsersModule } from '../users/users.module.js';
import { VmsModule } from '../vms/vms.module.js';
import { AccountsService } from './accounts.service.js';

/** Account management shared by the admin API and the CLI. */
@Module({
  imports: [AuthModule, UsersModule, VmsModule],
  providers: [AccountsService],
  exports: [AccountsService],
})
export class AccountsModule {}

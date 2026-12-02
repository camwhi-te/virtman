import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AccountsModule } from '../accounts/accounts.module.js';
import { validateEnv } from '../config/env.js';
import { DatabaseModule } from '../database/database.module.js';
import { HostsModule } from '../hosts/hosts.module.js';

/**
 * What CLI commands need, without HTTP: config, the database (pending
 * migrations run), and account management with the app's real session
 * handling (AccountsModule brings AuthModule), so a change made here ends
 * sessions and writes log_users/log_sessions exactly like the admin area.
 * HostsModule: Proxmox hosts, logged to log_hosts.
 */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }), DatabaseModule, AccountsModule, HostsModule],
})
export class CliModule {}

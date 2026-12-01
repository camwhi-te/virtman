import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LogUser } from './log-user.entity.js';
import { User } from './user.entity.js';
import { UserLogService } from './user-log.service.js';
import { UsersRepository } from './users.repository.js';
import { UsersService } from './users.service.js';

/**
 * Accounts and their history. PasswordHasher comes from the global
 * AuthenticationModule in the app, and from CliModule in the CLI.
 */
@Module({
  imports: [TypeOrmModule.forFeature([User, LogUser])],
  providers: [UsersRepository, UsersService, UserLogService],
  exports: [UsersRepository, UsersService, UserLogService],
})
export class UsersModule {}

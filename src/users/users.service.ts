import { Injectable } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import type { PublicUser, UserRole } from './user.entity.js';
import { UserLogService, type ChangeSource } from './user-log.service.js';
import { UsersRepository } from './users.repository.js';

/**
 * Creating accounts, the same way from every entry point: self-registration,
 * the admin area and the CLI. Needs only the database and a PasswordHasher,
 * so the CLI can run it without the HTTP app.
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly users: UsersRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly log: UserLogService,
  ) {}

  async create(
    input: { email: string; password: string; role: UserRole },
    source: ChangeSource,
  ): Promise<PublicUser> {
    const user = await this.users.create({
      email: input.email,
      passwordHash: await this.passwordHasher.hash(input.password),
      role: input.role,
    });
    await this.log.record({
      event: 'created',
      user,
      source,
      details: { email: { from: null, to: user.email }, role: { from: null, to: user.role } },
    });
    return user;
  }

  /** Whether an enabled admin exists: the CLI makes the first one without asking. */
  async hasActiveAdmin(): Promise<boolean> {
    return (await this.users.countActiveAdmins()) > 0;
  }
}

import { Injectable } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import type { PublicUser } from '../users/user.entity.js';
import { normalizeEmail, UsersRepository } from '../users/users.repository.js';
import { UsersService } from '../users/users.service.js';
import { SessionLogService } from './session-log.service.js';

/**
 * The password factor. Other first factors (OAuth, magic links) will sit
 * beside it and hand a user to `SignInService.signIn()` the same way.
 */
@Injectable()
export class CredentialsService {
  constructor(
    private readonly users: UsersRepository,
    private readonly usersService: UsersService,
    private readonly passwordHasher: PasswordHasher,
    private readonly log: SessionLogService,
  ) {}

  /** Self-registration always makes a standard user; admins come from the CLI or the admin area. */
  async register(email: string, password: string): Promise<PublicUser> {
    const user = await this.usersService.create({ email, password, role: 'user' }, { actor: null, via: 'register' });
    await this.log.record({ event: 'register', userId: user.id, email: user.email, method: 'password' });
    return user;
  }

  /** The user, or null when the email or the password is wrong, or the account is disabled. */
  async verify(email: string, password: string): Promise<PublicUser | null> {
    const found = await this.users.findCredentials(email);
    // Always check a hash: with no account (or no password) this checks a dummy
    // one, so the response time doesn't reveal which emails are registered.
    const valid = await this.passwordHasher.verify(password, found?.passwordHash ?? undefined);

    if (!valid || !found?.passwordHash) {
      await this.log.record({
        event: 'sign-in-failed',
        userId: found?.user.id,
        email: normalizeEmail(email).slice(0, 254),
        method: 'password',
        reason: !found ? 'unknown-email' : !found.passwordHash ? 'no-password' : 'wrong-password',
      });
      return null;
    }

    // Checked after the hash, so a disabled account answers as slowly as any other.
    if (found.user.disabledAt) {
      await this.log.record({
        event: 'sign-in-failed',
        userId: found.user.id,
        email: found.user.email,
        method: 'password',
        reason: 'disabled',
      });
      return null;
    }

    if (this.passwordHasher.needsRehash(found.passwordHash)) {
      await this.users.updatePasswordHash(found.user.id, await this.passwordHasher.hash(password));
    }
    return found.user;
  }
}

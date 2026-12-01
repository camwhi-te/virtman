import { Injectable } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import type { PublicUser } from '../users/user.entity.js';
import { normalizeEmail, UsersRepository } from '../users/users.repository.js';
import { SessionLogService } from './session-log.service.js';

/**
 * The password factor. Other first factors (OAuth, magic links) will sit
 * beside it and hand a user to `SignInService.signIn()` the same way.
 */
@Injectable()
export class CredentialsService {
  constructor(
    private readonly users: UsersRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly log: SessionLogService,
  ) {}

  async register(email: string, password: string): Promise<PublicUser> {
    const user = await this.users.create(email, await this.passwordHasher.hash(password));
    await this.log.record({ event: 'register', userId: user.id, email: user.email, method: 'password' });
    return user;
  }

  /** The user, or null when the email or the password is wrong. */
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

    if (this.passwordHasher.needsRehash(found.passwordHash)) {
      await this.users.updatePasswordHash(found.user.id, await this.passwordHasher.hash(password));
    }
    return found.user;
  }
}

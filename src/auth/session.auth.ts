import { Injectable } from '@nestjs/common';
import { AuthenticationRegistry, SessionCookieProvider, type SessionRecord } from '@nestjs/authentication';
import type { PublicUser } from '../users/user.entity.js';
import { UsersRepository } from '../users/users.repository.js';
import './auth.types.js';

/**
 * Authenticates requests by their session cookie. Loads the user on every
 * request, so a deleted or disabled user is signed out at once,
 * and a role change applies to their next request.
 * Future credential types (API keys, OAuth bearer tokens) register as
 * further providers next to this one.
 */
@Injectable()
export class SessionAuth extends SessionCookieProvider<PublicUser> {
  constructor(
    private readonly users: UsersRepository,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this); // order 0
  }

  protected async validate(session: SessionRecord) {
    const user = await this.users.findById(session.userId);
    return user && !user.disabledAt ? user : null; // null ends the session
  }
}

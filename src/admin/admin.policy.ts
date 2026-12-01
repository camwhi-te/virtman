import { Policy } from '@nestjs/authorization';
import { isAdmin, type PublicUser } from '../users/user.entity.js';

/**
 * The admin area. Every /api/admin controller carries
 * `@Can(AdminPolicy, 'administer')` at class level.
 *
 * Client-area features (machines, ...) get their own policies; give those a
 * `before(user) { if (isAdmin(user)) return true }` so admins can do everything.
 */
@Policy()
export class AdminPolicy {
  administer(user: PublicUser | null) {
    return isAdmin(user);
  }
}

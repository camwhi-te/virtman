import type { PublicUser } from '../users/user.entity.js';

// Tells @nestjs/authentication the user type: @CurrentUser(), AuthenticationContext
// and the providers all follow it.
declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: PublicUser;
  }
}

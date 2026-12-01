import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import {
  CurrentSession,
  CurrentUser,
  Public,
  SessionService,
  SignInService,
  type SessionRecord,
} from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { Throttle } from '@nestjs/throttler';
import type { PublicUser } from '../users/user.entity.js';
import { registerSchema, sessionIdSchema, signInSchema, type Register, type SignIn } from './auth.schemas.js';
import { CredentialsService } from './credentials.service.js';

/** Sign-up and sign-in are limited to 5 a minute per IP. */
const strictLimit = { default: { limit: 5, ttl: 60_000 } };

/** Every signed-in user manages their own account here; @Public() opens sign-up and sign-in. */
@Can.Anyone()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly signInService: SignInService,
    private readonly sessions: SessionService,
  ) {}

  @Public()
  @Throttle(strictLimit)
  @Post('register')
  async register(@Body({ schema: registerSchema }) body: Register) {
    const user = await this.credentials.register(body.email, body.password);
    await this.signInService.signIn(user.id, { method: 'password' }); // sets the session cookie
    return { user };
  }

  @Public()
  @Throttle(strictLimit)
  @Post('sign-in')
  @HttpCode(200)
  async signIn(@Body({ schema: signInSchema }) body: SignIn) {
    const user = await this.credentials.verify(body.email, body.password);
    if (!user) throw new UnauthorizedException('Invalid email or password');
    const { session } = await this.signInService.signIn(user.id, { method: 'password' });
    // Always false until 2FA is added: then the client must post a code next.
    return { user, mfaRequired: session.mfa === 'pending' };
  }

  @Post('sign-out')
  @HttpCode(204)
  async signOut() {
    if (!(await this.signInService.signOut())) throw new UnauthorizedException();
  }

  /** Ends every session of the user, this one included. */
  @Post('sign-out-everywhere')
  @HttpCode(204)
  async signOutEverywhere(@CurrentUser('id') userId: string) {
    await this.signInService.signOutEverywhere(userId);
  }

  @Get('me')
  me(@CurrentUser() user: PublicUser) {
    return { user };
  }

  /** Where the user is signed in. */
  @Get('sessions')
  async listSessions(@CurrentUser('id') userId: string, @CurrentSession() current: SessionRecord) {
    const now = Date.now();
    const sessions = await this.sessions.list(userId);
    return {
      sessions: sessions
        .filter((s) => s.expiresAt.getTime() > now)
        .sort((a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime())
        .map((s) => ({
          id: s.id,
          current: s.id === current.id,
          createdAt: s.createdAt,
          lastActiveAt: s.lastActiveAt,
          expiresAt: s.expiresAt,
          ip: s.metadata?.ip ?? null,
          userAgent: s.metadata?.userAgent ?? null,
        })),
    };
  }

  /** Signs one of the user's sessions out; another user's session is a 404. */
  @Delete('sessions/:id')
  @HttpCode(204)
  async revokeSession(
    @CurrentUser('id') userId: string,
    @Param('id', { schema: sessionIdSchema }) sessionId: string,
  ) {
    if (!(await this.sessions.revoke(sessionId, { userId }))) throw new NotFoundException('Session not found');
  }
}

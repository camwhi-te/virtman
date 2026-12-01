import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthenticationModule } from '@nestjs/authentication';
import type { Env } from '../config/env.js';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { CredentialsService } from './credentials.service.js';
import { LogSession } from './log-session.entity.js';
import { SessionLogService } from './session-log.service.js';
import { Session } from './session.entity.js';
import { SessionAuth } from './session.auth.js';
import { TypeOrmSessionStore } from './typeorm-session.store.js';

@Module({
  imports: [
    // Global: its guard puts every route behind sign-in; @Public() opens one.
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        session: {
          absoluteTtl: '30d',
          idleTtl: '7d',
          cookie: { secure: config.get('SESSION_COOKIE_SECURE', { infer: true }) },
          metadata: (request) => ({
            ip: request.ip,
            userAgent: request.headers['user-agent']?.slice(0, 512),
          }),
        },
      }),
    }),
    TypeOrmModule.forFeature([Session, LogSession]),
    UsersModule,
  ],
  controllers: [AuthController],
  providers: [TypeOrmSessionStore, SessionAuth, SessionLogService, CredentialsService],
  exports: [SessionLogService],
})
export class AuthModule {}

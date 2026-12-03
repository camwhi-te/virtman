import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthorizationModule } from '@nestjs/authorization';
import { AdminModule } from './admin/admin.module.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { BillingWorkerModule } from './billing/billing.module.js';
import { StoreModule } from './billing/store/store.module.js';
import { AuthModule } from './auth/auth.module.js';
import { validateEnv } from './config/env.js';
import { DatabaseModule } from './database/database.module.js';
import { UsersModule } from './users/users.module.js';
import { OwnedVmsModule } from './vms/owned/owned-vms.module.js';
import { VmSyncModule } from './vms/vm-sync.module.js';
import { WebModule } from './web/web.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    DatabaseModule,
    AuthModule, // before AuthorizationModule: its guard sets the user that authorization checks
    // Denies every route that declares no @Can(), @Can.Anyone() or @Public().
    AuthorizationModule.forRoot(),
    UsersModule,
    AdminModule,
    OwnedVmsModule,
    VmSyncModule,
    StoreModule,
    BillingWorkerModule,
    WebModule.register(),
  ],
  controllers: [AppController],
  providers: [
    AppService,
    // Its own provider, so tests can override it (overrideProvider(ThrottlerGuard)).
    ThrottlerGuard,
    { provide: APP_GUARD, useExisting: ThrottlerGuard },
  ],
})
export class AppModule {}

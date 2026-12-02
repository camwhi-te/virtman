import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PasswordHasher } from '@nestjs/authentication';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { configureApp } from '../../src/app.setup.js';

/** The real app on a fresh SQLite file, with the real migrations applied. */
export async function createTestApp(): Promise<{ app: NestExpressApplication; close: () => Promise<void> }> {
  const dir = mkdtempSync(join(tmpdir(), 'virtman-e2e-'));
  process.env.DB_TYPE = 'sqlite';
  process.env.DB_SQLITE_PATH = join(dir, 'test.sqlite');
  process.env.HOSTS_ENCRYPTION_KEY ??= randomBytes(32).toString('base64');
  process.env.VMS_SYNC_INTERVAL_MINUTES = '0'; // tests sync explicitly
  // Imported after the env is set: ConfigModule reads it when the module loads.
  const { AppModule } = await import('../../src/app.module.js');

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PasswordHasher)
    .useValue(new PasswordHasher({ logN: 10 })) // the default cost is ~0.3 s per hash
    .overrideProvider(ThrottlerGuard)
    .useValue({ canActivate: () => true })
    .compile();

  const app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
  await app.init();

  return {
    app,
    close: async () => {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

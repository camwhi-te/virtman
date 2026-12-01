import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import 'reflect-metadata';
import { AuthenticationStorage } from '@nestjs/authentication';
import { authenticationStoreContract } from '@nestjs/authentication/testing';
import { DataSource } from 'typeorm';
import { dataSourceOptions } from '../database/data-source-options.js';
import { Session } from './session.entity.js';
import { TypeOrmSessionStore } from './typeorm-session.store.js';

// The package's own contract suite for session stores, run against the real
// migrations on SQLite. Foreign keys are off here: the suite invents user ids
// that have no row in `users`.
describe('TypeOrmSessionStore (SessionStore contract, SQLite)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'session-store-'));
  const dataSource = new DataSource(
    dataSourceOptions({ DB_TYPE: 'sqlite', DB_SQLITE_PATH: join(dir, 'test.sqlite') }),
  );

  beforeAll(async () => {
    await dataSource.initialize(); // runs the migrations
    await dataSource.query('PRAGMA foreign_keys = OFF'); // TypeORM turns them on when it connects
  });

  afterAll(async () => {
    await dataSource.destroy();
    rmSync(dir, { recursive: true, force: true });
  });

  const cases = authenticationStoreContract(
    async () => {
      await dataSource.getRepository(Session).clear();
      return { sessions: new TypeOrmSessionStore(dataSource.getRepository(Session), new AuthenticationStorage()) };
    },
    { contracts: ['sessions'], concurrent: true },
  );

  it.each(cases.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    await c.run();
  });
});

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { dataSourceOptions } from '../database/data-source-options.js';
import { User, type UserRole } from './user.entity.js';
import { UsersRepository } from './users.repository.js';
import { userListQuerySchema } from './users.schemas.js';

// The real migrations on SQLite: the list query and the last-admin guard are SQL.
describe('UsersRepository (SQLite)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'users-repo-'));
  const dataSource = new DataSource(dataSourceOptions({ DB_TYPE: 'sqlite', DB_SQLITE_PATH: join(dir, 'test.sqlite') }));
  let repo: UsersRepository;

  beforeAll(async () => {
    await dataSource.initialize();
    repo = new UsersRepository(dataSource.getRepository(User));
  });
  beforeEach(() => dataSource.getRepository(User).clear());
  afterAll(async () => {
    await dataSource.destroy();
    rmSync(dir, { recursive: true, force: true });
  });

  const add = (email: string, role: UserRole = 'user') => repo.create({ email, passwordHash: null, role });
  const list = (query: Record<string, unknown>) => repo.list(userListQuerySchema.parse(query));

  describe('list', () => {
    beforeEach(async () => {
      for (const [email, role] of [
        ['delta@example.com', 'user'],
        ['alpha@example.com', 'admin'],
        ['charlie@example.com', 'user'],
        ['bravo@example.com', 'user'],
        ['under_score@example.com', 'user'],
        ['percent%sign@example.com', 'admin'],
      ] as const) {
        await add(email, role);
      }
    });

    it('sorts and pages, reporting the total', async () => {
      const first = await list({ sort: 'email', order: 'asc', pageSize: 4 });
      expect(first.items.map((u) => u.email)).toEqual([
        'alpha@example.com',
        'bravo@example.com',
        'charlie@example.com',
        'delta@example.com',
      ]);
      expect(first).toMatchObject({ page: 1, pageSize: 4, total: 6, totalPages: 2 });

      const second = await list({ sort: 'email', order: 'asc', pageSize: 4, page: 2 });
      expect(second.items.map((u) => u.email)).toEqual(['percent%sign@example.com', 'under_score@example.com']);

      const desc = await list({ sort: 'email', order: 'desc', pageSize: 1 });
      expect(desc.items[0].email).toBe('under_score@example.com');
    });

    it('filters by role, status and search, treating % and _ literally', async () => {
      expect((await list({ role: 'admin' })).total).toBe(2);
      expect((await list({ search: 'ALPHA' })).items.map((u) => u.email)).toEqual(['alpha@example.com']);
      expect((await list({ search: '%' })).items.map((u) => u.email)).toEqual(['percent%sign@example.com']);
      expect((await list({ search: '_' })).items.map((u) => u.email)).toEqual(['under_score@example.com']);
      expect((await list({ search: '   ' })).total).toBe(6);

      const bravo = (await repo.findByEmail('bravo@example.com'))!;
      await repo.update(bravo.id, { disabledAt: new Date() });
      expect((await list({ status: 'disabled' })).items.map((u) => u.email)).toEqual(['bravo@example.com']);
      expect((await list({ status: 'active' })).total).toBe(5);
    });

    it('rejects sort keys that are not exposed', () => {
      expect(userListQuerySchema.safeParse({ sort: 'passwordHash' }).success).toBe(false);
      expect(userListQuerySchema.safeParse({ pageSize: 1000 }).success).toBe(false);
    });
  });

  describe('keeping an enabled admin', () => {
    it('refuses to demote, disable or delete the last enabled admin', async () => {
      const only = await add('only@example.com', 'admin');
      await add('user@example.com');

      expect(await repo.update(only.id, { role: 'user' })).toBe('last-admin');
      expect(await repo.update(only.id, { disabledAt: new Date() })).toBe('last-admin');
      expect(await repo.delete(only.id)).toBe('last-admin');
      expect(await repo.findById(only.id)).toMatchObject({ role: 'admin', disabledAt: null });

      // Other changes to them still go through.
      expect(await repo.update(only.id, { email: 'renamed@example.com' })).toBe('done');
    });

    it('allows it once another enabled admin exists, and counts only enabled admins', async () => {
      const a = await add('a@example.com', 'admin');
      const b = await add('b@example.com', 'admin');
      expect(await repo.update(b.id, { disabledAt: new Date() })).toBe('done');
      // b is disabled, so a is now the last enabled admin.
      expect(await repo.update(a.id, { role: 'user' })).toBe('last-admin');
      expect(await repo.update(b.id, { disabledAt: null })).toBe('done');
      expect(await repo.update(a.id, { role: 'user' })).toBe('done');
      expect(await repo.countActiveAdmins()).toBe(1);
    });

    it('guards nothing for non-admins, and reports unknown ids', async () => {
      await add('admin@example.com', 'admin');
      const user = await add('user@example.com');
      expect(await repo.update(user.id, { disabledAt: new Date() })).toBe('done');
      expect(await repo.delete(user.id)).toBe('done');
      expect(await repo.delete(user.id)).toBe('not-found');
      expect(await repo.update('00000000-0000-4000-8000-000000000000', { role: 'user' })).toBe('not-found');
    });
  });

  it('rejects a taken email on update with 409', async () => {
    await add('taken@example.com');
    const other = await add('other@example.com');
    await expect(repo.update(other.id, { email: 'TAKEN@example.com' })).rejects.toMatchObject({ status: 409 });
  });
});

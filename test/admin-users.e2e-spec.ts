import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { SessionLogService } from '../src/auth/session-log.service.js';
import { logListQuerySchema } from '../src/common/log-list-query.js';
import { UserLogService } from '../src/users/user-log.service.js';
import { UsersService } from '../src/users/users.service.js';
import { createTestApp } from './support/test-app.js';

const password = 'correct horse battery staple';
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

describe('Admin: users (e2e)', () => {
  let app: INestApplication;
  let close: () => Promise<void>;
  let admin: string; // cookie
  let adminId: string;

  beforeAll(async () => {
    ({ app, close } = await createTestApp());
    // The first admin comes from the CLI in real life; the same service here.
    const user = await app
      .get(UsersService)
      .create({ email: 'root@example.com', password, role: 'admin' }, { actor: null, via: 'cli' });
    adminId = user.id;
    admin = await signIn('root@example.com');
  });

  afterAll(() => close());

  const http = () => request(app.getHttpServer());
  const cookieFrom = (res: request.Response) =>
    ([] as string[])
      .concat(res.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith('__Host-sid='))!
      .split(';')[0];
  async function signIn(email: string, pw = password) {
    return cookieFrom(await http().post('/api/auth/sign-in').send({ email, password: pw }).expect(200));
  }
  async function register(email: string) {
    const res = await http().post('/api/auth/register').send({ email, password }).expect(201);
    return { id: res.body.user.id as string, cookie: cookieFrom(res) };
  }
  const as = (cookie: string) => ({
    get: (path: string) => http().get(`/api/admin${path}`).set('cookie', cookie),
    post: (path: string, body?: object) => http().post(`/api/admin${path}`).set('cookie', cookie).send(body),
    patch: (path: string, body: object) => http().patch(`/api/admin${path}`).set('cookie', cookie).send(body),
    put: (path: string, body: object) => http().put(`/api/admin${path}`).set('cookie', cookie).send(body),
    delete: (path: string) => http().delete(`/api/admin${path}`).set('cookie', cookie),
  });
  const flushLogs = () => Promise.all([app.get(UserLogService).flush(), app.get(SessionLogService).flush()]);

  describe('access', () => {
    it('is 401 for guests and 403 for standard users, who keep their own area', async () => {
      await http().get('/api/admin/users').expect(401);
      const user = await register('standard@example.com');
      await as(user.cookie).get('/users').expect(403);
      await as(user.cookie).post('/users', { email: 'x@example.com', password }).expect(403);
      await as(user.cookie).delete(`/users/${adminId}`).expect(403);

      const me = await http().get('/api/auth/me').set('cookie', user.cookie).expect(200);
      expect(me.body.user).toMatchObject({ role: 'user', disabledAt: null });
      await http().get('/api/auth/sessions').set('cookie', user.cookie).expect(200);
    });

    it('gives a promotion and a demotion effect on the next request', async () => {
      const user = await register('promoted@example.com');
      await as(user.cookie).get('/users').expect(403);
      await as(admin).patch(`/users/${user.id}`, { role: 'admin' }).expect(200);
      await as(user.cookie).get('/users').expect(200);
      await as(admin).patch(`/users/${user.id}`, { role: 'user' }).expect(200);
      await as(user.cookie).get('/users').expect(403);
    });
  });

  describe('CRUD', () => {
    it('creates a user, logged with the admin as actor', async () => {
      const res = await as(admin).post('/users', { email: ' New@Example.com', password, role: 'admin' }).expect(201);
      expect(res.body.user).toMatchObject({ email: 'new@example.com', role: 'admin', activeSessions: 0 });
      expect(JSON.stringify(res.body)).not.toMatch(/hash/i);
      await signIn('new@example.com');

      await flushLogs();
      const audit = await as(admin).get(`/users/${res.body.user.id}/audit-log`).expect(200);
      expect(audit.body.items).toEqual([
        expect.objectContaining({ event: 'created', via: 'admin', actorId: adminId, actorEmail: 'root@example.com' }),
      ]);
    });

    it('validates input', async () => {
      await as(admin).post('/users', { email: 'new@example.com', password }).expect(409);
      await as(admin).post('/users', { email: 'short@example.com', password: 'short' }).expect(400);
      await as(admin).post('/users', { email: 'role@example.com', password, role: 'root' }).expect(400);
      await as(admin).get('/users/not-a-uuid').expect(400);
      await as(admin).get(`/users/${UNKNOWN_ID}`).expect(404);
      await as(admin).patch(`/users/${UNKNOWN_ID}`, { role: 'user' }).expect(404);
      await as(admin).patch(`/users/${adminId}`, {}).expect(400);
      await as(admin).patch(`/users/${adminId}`, { passwordHash: 'x' }).expect(400);
      await as(admin).get('/users?sort=passwordHash').expect(400);
      await as(admin).get('/users?pageSize=1000').expect(400);
    });

    it('lists with pagination, sorting, filters and session counts', async () => {
      for (const n of [1, 2, 3]) await register(`list-${n}@example.com`);
      const page = await as(admin).get('/users?search=list-&sort=email&order=desc&pageSize=2').expect(200);
      expect(page.body).toMatchObject({ page: 1, pageSize: 2, total: 3, totalPages: 2 });
      expect(page.body.items.map((u: { email: string }) => u.email)).toEqual([
        'list-3@example.com',
        'list-2@example.com',
      ]);
      expect(page.body.items[0]).toMatchObject({ activeSessions: 1, lastActiveAt: expect.any(String) });

      const next = await as(admin).get('/users?search=list-&sort=email&order=desc&pageSize=2&page=2').expect(200);
      expect(next.body.items.map((u: { email: string }) => u.email)).toEqual(['list-1@example.com']);

      const admins = await as(admin).get('/users?role=admin').expect(200);
      expect(admins.body.items.every((u: { role: string }) => u.role === 'admin')).toBe(true);
    });

    it('edits email and role, recording the diff', async () => {
      const user = await register('edit-me@example.com');
      const res = await as(admin).patch(`/users/${user.id}`, { email: 'Edited@example.com', role: 'admin' }).expect(200);
      expect(res.body.user).toMatchObject({ email: 'edited@example.com', role: 'admin' });
      await as(admin).patch(`/users/${user.id}`, { email: 'root@example.com' }).expect(409);

      await flushLogs();
      const audit = await as(admin).get(`/users/${user.id}/audit-log?event=updated`).expect(200);
      expect(audit.body.items[0].details).toEqual({
        email: { from: 'edit-me@example.com', to: 'edited@example.com' },
        role: { from: 'user', to: 'admin' },
      });
    });

    it('disables (signing out everywhere, refusing sign-in) and re-enables', async () => {
      const user = await register('disable-me@example.com');
      const res = await as(admin).patch(`/users/${user.id}`, { disabled: true }).expect(200);
      expect(res.body.user).toMatchObject({ disabledAt: expect.any(String), activeSessions: 0 });
      await http().get('/api/auth/me').set('cookie', user.cookie).expect(401);
      await http().post('/api/auth/sign-in').send({ email: 'disable-me@example.com', password }).expect(401);

      await as(admin).patch(`/users/${user.id}`, { disabled: false }).expect(200);
      await signIn('disable-me@example.com');

      await flushLogs();
      const log = await as(admin).get(`/users/${user.id}/session-log?order=asc`).expect(200);
      expect(log.body.items.map((l: { event: string }) => l.event)).toEqual([
        'register',
        'sign-in',
        'sessions-revoked',
        'sign-in-failed',
        'sign-in',
      ]);
      expect(log.body.items[3]).toMatchObject({ reason: 'disabled' });
    });

    it("won't let an admin lock themselves out", async () => {
      await as(admin).patch(`/users/${adminId}`, { role: 'user' }).expect(400);
      await as(admin).patch(`/users/${adminId}`, { disabled: true }).expect(400);
      await as(admin).delete(`/users/${adminId}`).expect(400);
      const me = await as(admin).get(`/users/${adminId}`).expect(200);
      expect(me.body.user).toMatchObject({ role: 'admin', disabledAt: null });
    });

    it('sets a password, ending the user’s sessions', async () => {
      const user = await register('reset-me@example.com');
      await as(admin).put(`/users/${user.id}/password`, { password: 'short' }).expect(400);
      await as(admin).put(`/users/${user.id}/password`, { password: 'a brand new passphrase' }).expect(204);
      await http().get('/api/auth/me').set('cookie', user.cookie).expect(401);
      await http().post('/api/auth/sign-in').send({ email: 'reset-me@example.com', password }).expect(401);
      await signIn('reset-me@example.com', 'a brand new passphrase');
    });

    it('keeps the admin’s own browser when they set their own password', async () => {
      const other = await signIn('root@example.com');
      await as(admin).put(`/users/${adminId}/password`, { password: 'root passphrase two' }).expect(204);
      await as(admin).get('/users').expect(200);
      await as(other).get('/users').expect(401);
    });

    it('deletes a user and their sessions, keeping their history', async () => {
      const user = await register('delete-me@example.com');
      await as(admin).delete(`/users/${user.id}`).expect(204);
      await as(admin).delete(`/users/${user.id}`).expect(404);
      await http().get('/api/auth/me').set('cookie', user.cookie).expect(401);
      await as(admin).get(`/users/${user.id}`).expect(404);

      await flushLogs();
      const rows = await app.get(UserLogService).list(user.id, logListQuerySchema.parse({ order: 'asc' }));
      expect(rows.items.map((r) => r.event)).toEqual(['created', 'deleted']);
    });
  });

  describe('sessions', () => {
    it('lists, revokes one, and revokes all of a user’s sessions', async () => {
      const user = await register('sessions@example.com');
      const second = await signIn('sessions@example.com');

      const list = await as(admin).get(`/users/${user.id}/sessions`).expect(200);
      expect(list.body.sessions).toHaveLength(2);
      expect(list.body.sessions.every((s: { current: boolean }) => !s.current)).toBe(true);
      expect(list.body.sessions[0]).toMatchObject({ ip: expect.any(String), expiresAt: expect.any(String) });

      // Revoke the one behind `user.cookie` (the oldest).
      const oldest = list.body.sessions.at(-1).id;
      await as(admin).delete(`/users/${user.id}/sessions/${oldest}`).expect(204);
      await as(admin).delete(`/users/${user.id}/sessions/${oldest}`).expect(404);
      await http().get('/api/auth/me').set('cookie', user.cookie).expect(401);
      await http().get('/api/auth/me').set('cookie', second).expect(200);

      // An admin can't reach another user's session through this user.
      const adminSessions = await as(admin).get(`/users/${adminId}/sessions`).expect(200);
      expect(adminSessions.body.sessions.some((s: { current: boolean }) => s.current)).toBe(true);
      const adminSession = adminSessions.body.sessions[0].id;
      await as(admin).delete(`/users/${user.id}/sessions/${adminSession}`).expect(404);

      await as(admin).delete(`/users/${user.id}/sessions`).expect(204);
      await http().get('/api/auth/me').set('cookie', second).expect(401);
      expect((await as(admin).get(`/users/${user.id}/sessions`).expect(200)).body.sessions).toEqual([]);
    });

    it('pages and filters the session log', async () => {
      const user = await register('history@example.com');
      for (let i = 0; i < 3; i++) await signIn('history@example.com');
      await http().post('/api/auth/sign-in').send({ email: 'history@example.com', password: 'wrong!' }).expect(401);
      await flushLogs();

      const page = await as(admin).get(`/users/${user.id}/session-log?pageSize=2`).expect(200);
      expect(page.body).toMatchObject({ total: 6, totalPages: 3, page: 1 });
      expect(page.body.items[0].event).toBe('sign-in-failed'); // newest first

      const signIns = await as(admin).get(`/users/${user.id}/session-log?event=sign-in`).expect(200);
      expect(signIns.body.total).toBe(4);
      await as(admin).get(`/users/${user.id}/session-log?sort=ip`).expect(400);
    });
  });
});

import type { INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import type { FindOptionsWhere, Repository } from 'typeorm';
import { LogSession } from '../src/auth/log-session.entity.js';
import { SessionLogService } from '../src/auth/session-log.service.js';
import { Session } from '../src/auth/session.entity.js';
import { createTestApp } from './support/test-app.js';

const password = 'correct horse battery staple';
const userAgent = 'e2e-browser/1.0';

describe('Auth (e2e)', () => {
  let app: INestApplication;
  let close: () => Promise<void>;
  let logs: Repository<LogSession>;
  let sessions: Repository<Session>;

  beforeAll(async () => {
    ({ app, close } = await createTestApp());
    logs = app.get(getRepositoryToken(LogSession));
    sessions = app.get(getRepositoryToken(Session));
  });

  afterAll(() => close());

  const http = () => request(app.getHttpServer());
  /** The session cookie a response set, as a Cookie header value. */
  const cookieFrom = (res: request.Response) => {
    const setCookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    const sid = setCookie.find((c) => c.startsWith('__Host-sid='));
    expect(sid, 'session cookie').toBeDefined();
    expect(sid).toMatch(/HttpOnly/i);
    return sid!.split(';')[0];
  };
  const register = (email: string) =>
    http().post('/api/auth/register').set('user-agent', userAgent).send({ email, password });
  const signIn = (email: string, pw = password) =>
    http().post('/api/auth/sign-in').set('user-agent', userAgent).send({ email, password: pw });
  const logsFor = async (where: FindOptionsWhere<LogSession>) => {
    await app.get(SessionLogService).flush();
    return logs.find({ where, order: { createdAt: 'ASC' } });
  };

  it('registers, signs the new user in, and never returns the password hash', async () => {
    const res = await register('Alice@Example.com ').expect(201);
    expect(res.body.user).toMatchObject({ email: 'alice@example.com' });
    expect(JSON.stringify(res.body)).not.toMatch(/hash/i);

    const me = await http().get('/api/auth/me').set('cookie', cookieFrom(res)).expect(200);
    expect(me.body.user.id).toBe(res.body.user.id);

    const [registered, signedIn] = await logsFor({ userId: res.body.user.id });
    expect(registered).toMatchObject({ event: 'register', method: 'password', userAgent });
    expect(signedIn).toMatchObject({ event: 'sign-in', method: 'password', userAgent });
    expect(signedIn.ip).toBeTruthy();
  });

  it('rejects a taken email with 409 and a short password with 400', async () => {
    await register('bob@example.com').expect(201);
    await register('BOB@example.com').expect(409);
    await http().post('/api/auth/register').send({ email: 'carol@example.com', password: 'short' }).expect(400);
    await http().post('/api/auth/register').send({ email: 'not-an-email', password }).expect(400);
  });

  it('answers a wrong password and an unknown email identically, and logs both', async () => {
    await register('dave@example.com').expect(201);
    const wrong = await signIn('dave@example.com', 'not the password!').expect(401);
    const unknown = await signIn('nobody@example.com').expect(401);
    expect(wrong.body).toEqual(unknown.body);
    expect(wrong.headers['set-cookie']).toBeUndefined();

    expect(await logsFor({ email: 'dave@example.com', event: 'sign-in-failed' })).toEqual([
      expect.objectContaining({ reason: 'wrong-password', userId: expect.any(String), userAgent }),
    ]);
    expect(await logsFor({ email: 'nobody@example.com' })).toEqual([
      expect.objectContaining({ event: 'sign-in-failed', reason: 'unknown-email', userId: null }),
    ]);
  });

  it('requires a session for protected routes', async () => {
    await http().get('/api/auth/me').expect(401);
    await http().get('/api/auth/me').set('cookie', '__Host-sid=forged').expect(401);
  });

  it('records each sign-in as a session row, lists and revokes them', async () => {
    const first = cookieFrom(await register('erin@example.com').expect(201));
    const second = cookieFrom(await signIn('erin@example.com').expect(200));

    const { body } = await http().get('/api/auth/sessions').set('cookie', second).expect(200);
    expect(body.sessions).toHaveLength(2);
    const current = body.sessions.find((s: { current: boolean }) => s.current);
    const other = body.sessions.find((s: { current: boolean }) => !s.current);
    expect(current).toMatchObject({ userAgent, ip: expect.any(String) });

    const row = await sessions.findOneByOrFail({ id: current.id });
    expect(row.metadata).toMatchObject({ userAgent });
    expect(row.expiresAt.getTime()).toBeGreaterThan(Date.now());

    // Another user can't see or revoke it.
    const mallory = cookieFrom(await register('mallory@example.com').expect(201));
    await http().delete(`/api/auth/sessions/${other.id}`).set('cookie', mallory).expect(404);

    await http().delete(`/api/auth/sessions/${other.id}`).set('cookie', second).expect(204);
    await http().get('/api/auth/me').set('cookie', first).expect(401);
    await http().get('/api/auth/me').set('cookie', second).expect(200);
    expect(await sessions.findOneBy({ id: other.id })).toBeNull();
    expect(await logsFor({ sessionId: other.id, event: 'sign-out' })).toHaveLength(1);
  });

  it('signs out, deleting the session and logging it', async () => {
    const res = await register('frank@example.com').expect(201);
    const cookie = cookieFrom(res);
    await http().post('/api/auth/sign-out').set('cookie', cookie).expect(204);
    await http().get('/api/auth/me').set('cookie', cookie).expect(401);
    await http().post('/api/auth/sign-out').expect(401);

    expect(await sessions.findBy({ userId: res.body.user.id })).toEqual([]);
    const events = (await logsFor({ userId: res.body.user.id })).map((l) => l.event);
    expect(events).toEqual(['register', 'sign-in', 'sign-out']);
  });

  it('signs out everywhere', async () => {
    const res = await register('grace@example.com').expect(201);
    const a = cookieFrom(res);
    const b = cookieFrom(await signIn('grace@example.com').expect(200));
    await http().post('/api/auth/sign-out-everywhere').set('cookie', b).expect(204);
    await http().get('/api/auth/me').set('cookie', a).expect(401);
    await http().get('/api/auth/me').set('cookie', b).expect(401);
    expect(await sessions.findBy({ userId: res.body.user.id })).toEqual([]);
    expect((await logsFor({ userId: res.body.user.id })).map((l) => l.event)).toContain('sign-out-everywhere');
  });
});

import type { INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import type { Repository } from 'typeorm';
import { HostLogService } from '../src/hosts/host-log.service.js';
import { HostTag } from '../src/hosts/host-tag.entity.js';
import { Host } from '../src/hosts/host.entity.js';
import { UsersService } from '../src/users/users.service.js';
import { startFakeProxmox, type FakeProxmox } from './support/fake-proxmox.js';
import { createTestApp } from './support/test-app.js';

const password = 'correct horse battery staple';
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

describe('Admin: hosts (e2e)', () => {
  let app: INestApplication;
  let close: () => Promise<void>;
  let pve: FakeProxmox;
  let admin: string; // cookie
  let adminId: string;

  beforeAll(async () => {
    pve = await startFakeProxmox();
    ({ app, close } = await createTestApp());
    const user = await app
      .get(UsersService)
      .create({ email: 'root@example.com', password, role: 'admin' }, { actor: null, via: 'cli' });
    adminId = user.id;
    admin = await signIn('root@example.com');
  });

  afterAll(async () => {
    await close();
    await pve.close();
  });

  beforeEach(() => {
    pve.authHeaders.length = 0;
  });

  const http = () => request(app.getHttpServer());
  const cookieFrom = (res: request.Response) =>
    ([] as string[])
      .concat(res.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith('__Host-sid='))!
      .split(';')[0];
  async function signIn(email: string) {
    return cookieFrom(await http().post('/api/auth/sign-in').send({ email, password }).expect(200));
  }
  const as = (cookie: string) => ({
    get: (path: string) => http().get(`/api/admin${path}`).set('cookie', cookie),
    post: (path: string, body?: object) => http().post(`/api/admin${path}`).set('cookie', cookie).send(body),
    patch: (path: string, body: object) => http().patch(`/api/admin${path}`).set('cookie', cookie).send(body),
    delete: (path: string) => http().delete(`/api/admin${path}`).set('cookie', cookie),
  });
  const flushLogs = () => app.get(HostLogService).flush();
  const newHost = (over: object = {}) => ({
    name: `pve-${Math.random().toString(36).slice(2, 8)}`,
    url: pve.url,
    tokenId: pve.tokenId,
    tokenSecret: pve.tokenSecret,
    fingerprint: pve.fingerprint,
    ...over,
  });
  async function create(over: object = {}) {
    const res = await as(admin).post('/hosts', newHost(over)).expect(201);
    return res.body.host as { id: string; name: string } & Record<string, unknown>;
  }
  const auditLog = async (id: string) => {
    await flushLogs();
    return (await as(admin).get(`/hosts/${id}/audit-log`).expect(200)).body.items as Record<string, unknown>[];
  };

  it('is 401 for guests and 403 for standard users', async () => {
    await http().get('/api/admin/hosts').expect(401);
    const res = await http().post('/api/auth/register').send({ email: 'standard@example.com', password }).expect(201);
    const user = cookieFrom(res);
    await as(user).get('/hosts').expect(403);
    await as(user).post('/hosts', newHost()).expect(403);
    await as(user).get(`/hosts/certificate?url=${encodeURIComponent(pve.url)}`).expect(403);
  });

  it('serves the enrolment script to admins only', async () => {
    const res = await as(admin).get('/hosts/enrol-script').expect(200);
    expect(res.headers['content-disposition']).toContain('pve-enroll.sh');
    expect(res.text ?? res.body.toString()).toMatch(/^#!\/usr\/bin\/env bash/);
    await http().get('/api/admin/hosts/enrol-script').expect(401);
  });

  describe('create', () => {
    it('checks the connection, stores the result, and never returns the secret', async () => {
      const res = await as(admin)
        .post('/hosts', newHost({ name: 'lab-1', url: pve.url.replace('https://', ''), tags: ['Lab', 'gpu', 'lab'] }))
        .expect(201);
      expect(res.body.check).toMatchObject({ ok: true, version: '9.0.3', node: 'pve' });
      expect(res.body.host).toMatchObject({
        name: 'lab-1',
        url: pve.url,
        tokenId: pve.tokenId,
        fingerprint: pve.fingerprint,
        enabled: true,
        tags: ['gpu', 'lab'],
        lastCheckOk: true,
        pveVersion: '9.0.3',
        nodeName: 'pve',
      });
      const fetched = await as(admin).get(`/hosts/${res.body.host.id}`).expect(200);
      for (const body of [res.body, fetched.body]) {
        expect(JSON.stringify(body)).not.toContain(pve.tokenSecret);
        expect(JSON.stringify(body)).not.toMatch(/tokenSecret/);
      }

      // Stored sealed, not in the clear.
      const row = await app
        .get<Repository<Host>>(getRepositoryToken(Host))
        .createQueryBuilder('h')
        .addSelect('h.tokenSecret')
        .where('h.id = :id', { id: res.body.host.id })
        .getOneOrFail();
      expect(row.tokenSecret).toMatch(/^v1:/);
      expect(row.tokenSecret).not.toContain(pve.tokenSecret);

      const log = await auditLog(res.body.host.id);
      expect(log).toEqual([
        expect.objectContaining({ event: 'created', hostName: 'lab-1', via: 'admin', actorId: adminId, actorEmail: 'root@example.com' }),
      ]);
      expect(log[0].details).toMatchObject({ tags: { from: null, to: ['gpu', 'lab'] }, check: { ok: true } });
      expect(JSON.stringify(log)).not.toContain(pve.tokenSecret);
    });

    it('refuses with 422 when the check fails, unless forced', async () => {
      const res = await as(admin).post('/hosts', newHost({ name: 'bad-token', tokenSecret: 'wrong' })).expect(422);
      expect(res.body.check).toMatchObject({ ok: false, code: 'unauthorized' });
      await as(admin).get('/hosts?search=bad-token').expect(200).expect((r) => expect(r.body.total).toBe(0));

      const forced = await as(admin).post('/hosts', newHost({ name: 'bad-token', tokenSecret: 'wrong', force: true })).expect(201);
      expect(forced.body.host).toMatchObject({ lastCheckOk: false, lastCheckCode: 'unauthorized', pveVersion: null });
    });

    it("offers the certificate to pin when it isn't trusted, without sending the token", async () => {
      const res = await as(admin).post('/hosts', newHost({ name: 'no-pin', fingerprint: '' })).expect(422);
      expect(res.body.check).toMatchObject({ code: 'tls-untrusted', fingerprint: pve.fingerprint });
      expect(pve.authHeaders).toEqual([]);

      const cert = await as(admin).get(`/hosts/certificate?url=${encodeURIComponent(pve.url)}`).expect(200);
      expect(cert.body.certificate).toMatchObject({ fingerprint: pve.fingerprint, trusted: false });
    });

    it('validates input', async () => {
      await create({ name: 'dupe' });
      await as(admin).post('/hosts', newHost({ name: 'dupe' })).expect(409);
      await as(admin).post('/hosts', newHost({ url: 'http://pve:8006' })).expect(400);
      await as(admin).post('/hosts', newHost({ tokenId: 'root@pam' })).expect(400);
      await as(admin).post('/hosts', newHost({ fingerprint: 'AB:CD' })).expect(400);
      await as(admin).post('/hosts', newHost({ tags: ['no spaces'] })).expect(400);
      await as(admin).post('/hosts', newHost({ id: UNKNOWN_ID })).expect(400);
      await as(admin).get('/hosts/not-a-uuid').expect(400);
      await as(admin).get(`/hosts/${UNKNOWN_ID}`).expect(404);
      await as(admin).get('/hosts?sort=tokenSecret').expect(400);
    });
  });

  describe('list', () => {
    it('filters by tag, status and health, and lists tags with counts', async () => {
      await create({ name: 'list-a', tags: ['zone-a', 'prod'] });
      await create({ name: 'list-b', tags: ['zone-a'], enabled: false });
      await create({ name: 'list-c', tags: ['zone-b'], tokenSecret: 'wrong', force: true });

      const names = async (q: string) =>
        ((await as(admin).get(`/hosts?search=list-&${q}`).expect(200)).body.items as { name: string }[]).map((h) => h.name);
      expect(await names('tag=zone-a')).toEqual(['list-a', 'list-b']);
      expect(await names('tag=ZONE-A')).toEqual(['list-a', 'list-b']);
      expect(await names('status=disabled')).toEqual(['list-b']);
      expect(await names('health=failing')).toEqual(['list-c']);
      expect(await names('health=ok&status=enabled')).toEqual(['list-a']);
      expect(await names('sort=name&order=desc&pageSize=2')).toEqual(['list-c', 'list-b']);

      const tags = await as(admin).get('/hosts/tags').expect(200);
      expect(tags.body.tags).toEqual(expect.arrayContaining([{ tag: 'zone-a', hosts: 2 }, { tag: 'zone-b', hosts: 1 }]));
    });
  });

  describe('update', () => {
    it('logs field changes; re-checks only when how the host is reached changes', async () => {
      const host = await create({ name: 'edit-me', tags: ['a'] });
      pve.authHeaders.length = 0;

      const res = await as(admin).patch(`/hosts/${host.id}`, { name: 'edited', notes: 'rack 4', tags: ['b', 'a'], enabled: false }).expect(200);
      expect(res.body.check).toBeNull();
      expect(res.body.host).toMatchObject({ name: 'edited', notes: 'rack 4', tags: ['a', 'b'], enabled: false });
      expect(pve.authHeaders).toEqual([]);

      const log = await auditLog(host.id);
      expect(log[0]).toMatchObject({
        event: 'updated',
        hostName: 'edited',
        details: {
          name: { from: 'edit-me', to: 'edited' },
          notes: { from: null, to: 'rack 4' },
          tags: { from: ['a'], to: ['a', 'b'] },
          enabled: { from: true, to: false },
        },
      });

      // Unpinning is a connection change: checked, and refused because the cert isn't CA-trusted.
      const unpin = await as(admin).patch(`/hosts/${host.id}`, { fingerprint: null }).expect(422);
      expect(unpin.body.check.code).toBe('tls-untrusted');
      expect((await as(admin).get(`/hosts/${host.id}`)).body.host.fingerprint).toBe(pve.fingerprint);
    });

    it('rotates the secret as its own event, without logging it', async () => {
      const host = await create({ name: 'rotate' });
      await as(admin).patch(`/hosts/${host.id}`, { tokenSecret: 'not-the-secret' }).expect(422);

      const old = pve.tokenSecret;
      pve.tokenSecret = '0d1e2f3a-4b5c-4d6e-8f70-8192a3b4c5d6';
      try {
        const res = await as(admin).patch(`/hosts/${host.id}`, { tokenSecret: pve.tokenSecret }).expect(200);
        expect(res.body.check).toMatchObject({ ok: true });
        const log = await auditLog(host.id);
        expect(log.map((e) => e.event)).toEqual(['secret-rotated', 'created']);
        expect(JSON.stringify(log)).not.toContain(pve.tokenSecret);

        // The same secret again isn't a change.
        await as(admin).patch(`/hosts/${host.id}`, { tokenSecret: pve.tokenSecret }).expect(200);
        expect((await auditLog(host.id)).length).toBe(2);
      } finally {
        pve.tokenSecret = old;
      }
    });

    it('409s on a name clash and 404s on an unknown host', async () => {
      await create({ name: 'taken' });
      const host = await create();
      await as(admin).patch(`/hosts/${host.id}`, { name: 'taken' }).expect(409);
      await as(admin).patch(`/hosts/${UNKNOWN_ID}`, { name: 'x' }).expect(404);
      await as(admin).patch(`/hosts/${host.id}`, { force: true }).expect(400);
    });
  });

  describe('test connection', () => {
    it('stores and logs each result', async () => {
      const host = await create({ name: 'tested' });
      pve.state.version = '9.1.0';
      try {
        const ok = await as(admin).post(`/hosts/${host.id}/test`).expect(200);
        expect(ok.body).toMatchObject({ check: { ok: true, version: '9.1.0' }, host: { pveVersion: '9.1.0' } });
      } finally {
        pve.state.version = '9.0.3';
      }
      const log = await auditLog(host.id);
      expect(log[0]).toMatchObject({ event: 'connection-tested', details: { ok: true, version: '9.1.0' } });
    });
  });

  describe('delete', () => {
    it("removes the host and its tags but keeps its history, and doesn't contact Proxmox", async () => {
      const host = await create({ name: 'doomed', tags: ['x'] });
      pve.authHeaders.length = 0;
      await as(admin).delete(`/hosts/${host.id}`).expect(204);
      expect(pve.authHeaders).toEqual([]);

      await as(admin).get(`/hosts/${host.id}`).expect(404);
      await as(admin).delete(`/hosts/${host.id}`).expect(404);
      expect(await app.get<Repository<HostTag>>(getRepositoryToken(HostTag)).countBy({ hostId: host.id })).toBe(0);

      const log = await auditLog(host.id);
      expect(log[0]).toMatchObject({ event: 'deleted', hostName: 'doomed', details: { tags: ['x'], url: pve.url } });
    });
  });
});

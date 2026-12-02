import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { UsersService } from '../src/users/users.service.js';
import { startFakeProxmox, type FakeProxmox } from './support/fake-proxmox.js';
import { createTestApp } from './support/test-app.js';

const password = 'correct horse battery staple';

/** Who owns which VM (admin API), and each user's own VMs (client API, /api/vms). */
describe('VM owners and the client area (e2e)', () => {
  let app: INestApplication;
  let close: () => Promise<void>;
  let pve: FakeProxmox;
  const cookies: Record<string, string> = {};
  const ids: Record<string, string> = {};
  let web1: string;
  let app1: string;

  const signIn = async (email: string) => {
    const res = await request(app.getHttpServer()).post('/api/auth/sign-in').send({ email, password });
    return ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('__Host-sid='))!.split(';')[0];
  };
  const http = (who: string) => ({
    get: (path: string) => request(app.getHttpServer()).get(`/api${path}`).set('cookie', cookies[who]),
    post: (path: string, body?: object) => request(app.getHttpServer()).post(`/api${path}`).set('cookie', cookies[who]).send(body),
    put: (path: string, body: object) => request(app.getHttpServer()).put(`/api${path}`).set('cookie', cookies[who]).send(body),
    delete: (path: string) => request(app.getHttpServer()).delete(`/api${path}`).set('cookie', cookies[who]),
  });
  const admin = () => http('root');
  const history = async (id: string) =>
    (await admin().get(`/admin/vms/${id}/audit-log`).expect(200)).body.items as { event: string; via: string; actorEmail: string | null; details: Record<string, unknown> }[];

  beforeAll(async () => {
    pve = await startFakeProxmox();
    pve.state.qemu = [
      { vmid: 100, name: 'web1', status: 'stopped', config: { name: 'web1', cores: 2, memory: '2048', description: 'internal note', net0: 'virtio=BC:24:11:00:00:01,bridge=vmbr0' } },
      { vmid: 101, name: 'app1', status: 'stopped', config: { name: 'app1', memory: '512', net0: 'virtio=BC:24:11:00:00:02,bridge=vmbr0' } },
    ];
    ({ app, close } = await createTestApp());
    const users = app.get(UsersService);
    for (const [name, role] of [['root', 'admin'], ['bob', 'user'], ['eve', 'user']] as const) {
      ids[name] = (await users.create({ email: `${name}@example.com`, password, role }, { actor: null, via: 'cli' })).id;
      cookies[name] = await signIn(`${name}@example.com`);
    }
    const host = await admin()
      .post('/admin/hosts', { name: 'pve1', url: pve.url, tokenId: pve.tokenId, tokenSecret: pve.tokenSecret, fingerprint: pve.fingerprint })
      .expect(201);
    await admin().post('/admin/vms/sync', { hostId: host.body.host.id }).expect(200);
    const items = (await admin().get('/admin/vms?sort=vmid').expect(200)).body.items as { id: string }[];
    [web1, app1] = items.map((v) => v.id);
  });

  afterAll(async () => {
    await close();
    await pve.close();
  });

  it('discovered VMs belong to nobody, and the admin list can show just those', async () => {
    const vm = (await admin().get(`/admin/vms/${web1}`).expect(200)).body.vm;
    expect(vm).toMatchObject({ ownerId: null, ownerEmail: null });
    expect((await admin().get('/admin/vms?ownerId=none').expect(200)).body.total).toBe(2);
    expect((await http('bob').get('/vms').expect(200)).body).toMatchObject({ items: [], total: 0 });
  });

  it('an admin assigns a VM to a user; it is logged and the user is told nothing else changed', async () => {
    const res = await admin().put(`/admin/vms/${web1}/owner`, { ownerId: ids.bob }).expect(200);
    expect(res.body.vm).toMatchObject({ ownerId: ids.bob, ownerEmail: 'bob@example.com' });
    expect((await history(web1))[0]).toMatchObject({
      event: 'assigned',
      via: 'admin',
      actorEmail: 'root@example.com',
      details: { owner: { from: null, to: 'bob@example.com' } },
    });
    // Assigning the same owner again changes and logs nothing.
    await admin().put(`/admin/vms/${web1}/owner`, { ownerId: ids.bob }).expect(200);
    expect((await history(web1)).filter((e) => e.event === 'assigned')).toHaveLength(1);

    expect((await admin().get(`/admin/vms?ownerId=${ids.bob}`).expect(200)).body.items.map((v: { name: string }) => v.name)).toEqual(['web1']);
    expect((await admin().get('/admin/vms?search=bob@').expect(200)).body.items.map((v: { name: string }) => v.name)).toEqual(['web1']);
  });

  it('refuses an owner who doesn\'t exist, and assignment is for admins only', async () => {
    const res = await admin().put(`/admin/vms/${app1}/owner`, { ownerId: '00000000-0000-4000-8000-000000000000' }).expect(422);
    expect(res.body.message).toContain("doesn't exist");
    await http('bob').put(`/admin/vms/${web1}/owner`, { ownerId: ids.eve }).expect(403);
  });

  it('a user lists and reads their own VMs, without the host, owner or admin notes', async () => {
    const page = (await http('bob').get('/vms').expect(200)).body;
    expect(page.items.map((v: { name: string }) => v.name)).toEqual(['web1']);
    const { vm } = (await http('bob').get(`/vms/${web1}`).expect(200)).body;
    expect(vm).toMatchObject({ id: web1, name: 'web1', vmid: 100, cores: 2, memoryMib: 2048, status: 'stopped' });
    for (const hidden of ['hostId', 'hostName', 'ownerId', 'ownerEmail', 'description', 'host', 'owner']) expect(vm).not.toHaveProperty(hidden);
    await http('bob').get('/vms?sort=host').expect(400);
  });

  it('someone else\'s VM is a 404, as if it didn\'t exist', async () => {
    await http('eve').get(`/vms/${web1}`).expect(404);
    pve.writes.length = 0;
    await http('eve').post(`/vms/${web1}/power`, { action: 'start' }).expect(404);
    await http('bob').get(`/vms/${app1}`).expect(404); // nobody's
    expect(pve.writes).toEqual([]);
  });

  it('an owner runs power actions, logged as theirs from the client area', async () => {
    const res = await http('bob').post(`/vms/${web1}/power`, { action: 'start' }).expect(200);
    expect(res.body).toMatchObject({ done: true, vm: { status: 'running' } });
    expect(res.body.vm).not.toHaveProperty('hostName');
    expect((await history(web1))[0]).toMatchObject({ event: 'started', via: 'client', actorEmail: 'bob@example.com', details: { ok: true } });
  });

  it('owners can\'t change or delete VMs: there are no such routes for them', async () => {
    await request(app.getHttpServer()).patch(`/api/vms/${web1}`).set('cookie', cookies.bob).send({ cores: 8 }).expect(404);
    await http('bob').delete(`/vms/${web1}`).expect(404);
  });

  it('a sync keeps the owner', async () => {
    pve.state.qemu[0].config.cores = 4;
    await admin().post('/admin/vms/sync', {}).expect(200);
    expect((await admin().get(`/admin/vms/${web1}`).expect(200)).body.vm).toMatchObject({ cores: 4, ownerId: ids.bob });
  });

  it('an admin moves a VM to another user, or unassigns it', async () => {
    await admin().put(`/admin/vms/${web1}/owner`, { ownerId: ids.eve }).expect(200);
    await http('bob').get(`/vms/${web1}`).expect(404);
    await http('eve').get(`/vms/${web1}`).expect(200);
    await admin().put(`/admin/vms/${web1}/owner`, { ownerId: null }).expect(200);
    await http('eve').get(`/vms/${web1}`).expect(404);
    expect((await history(web1)).filter((e) => e.event === 'assigned').map((e) => e.details.owner)).toEqual([
      { from: 'eve@example.com', to: null },
      { from: 'bob@example.com', to: 'eve@example.com' },
      { from: null, to: 'bob@example.com' },
    ]);
  });

  it('deleting a user unassigns their VMs, and logs each', async () => {
    await admin().put(`/admin/vms/${app1}/owner`, { ownerId: ids.eve }).expect(200);
    await admin().delete(`/admin/users/${ids.eve}`).expect(204);
    expect((await admin().get(`/admin/vms/${app1}`).expect(200)).body.vm.ownerId).toBeNull();
    expect((await history(app1))[0]).toMatchObject({
      event: 'assigned',
      details: { owner: { from: 'eve@example.com', to: null }, reason: 'owner-deleted' },
    });
  });
});

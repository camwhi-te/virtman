import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { UsersService } from '../src/users/users.service.js';
import { VmSyncWorker } from '../src/vms/vm-sync.worker.js';
import { startFakeProxmox, type FakeProxmox } from './support/fake-proxmox.js';
import { createTestApp } from './support/test-app.js';

const password = 'correct horse battery staple';

describe('Admin: VMs (e2e)', () => {
  let app: INestApplication;
  let close: () => Promise<void>;
  let pve: FakeProxmox;
  let admin: string;
  let user: string;
  let hostId: string;
  let bobId: string;

  const signIn = async (email: string) => {
    const res = await request(app.getHttpServer()).post('/api/auth/sign-in').send({ email, password });
    return ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('__Host-sid='))!.split(';')[0];
  };

  beforeAll(async () => {
    pve = await startFakeProxmox();
    pve.state.network = [
      { iface: 'eno1', type: 'eth', active: 1 },
      { iface: 'vmbr0', type: 'bridge', active: 1, cidr: '198.51.100.2/29' },
      { iface: 'vmbr1', type: 'bridge', active: 1, comments: 'routed /28' },
    ];
    pve.state.qemu = [
      {
        vmid: 100,
        name: 'web1',
        status: 'running',
        config: { name: 'web1', cores: 2, memory: '2048', scsi0: 'local:100/vm-100-disk-0.raw,size=32G', net0: 'virtio=BC:24:11:00:00:01,bridge=vmbr1', ipconfig0: 'ip=203.0.113.10/28,gw=203.0.113.1' },
      },
      { vmid: 101, name: 'app1', status: 'stopped', config: { name: 'app1', memory: '512', net0: 'virtio=BC:24:11:00:00:02,bridge=vmbr0' } },
    ];
    ({ app, close } = await createTestApp());
    const users = app.get(UsersService);
    await users.create({ email: 'root@example.com', password, role: 'admin' }, { actor: null, via: 'cli' });
    bobId = (await users.create({ email: 'bob@example.com', password, role: 'user' }, { actor: null, via: 'cli' })).id;
    admin = await signIn('root@example.com');
    user = await signIn('bob@example.com');
    const host = await as()
      .post('/hosts', { name: 'pve1', url: pve.url, tokenId: pve.tokenId, tokenSecret: pve.tokenSecret, fingerprint: pve.fingerprint })
      .expect(201);
    hostId = host.body.host.id;
  });

  afterAll(async () => {
    await close();
    await pve.close();
  });

  const as = (cookie = () => admin) => ({
    get: (path: string) => request(app.getHttpServer()).get(`/api/admin${path}`).set('cookie', cookie()),
    post: (path: string, body?: object) => request(app.getHttpServer()).post(`/api/admin${path}`).set('cookie', cookie()).send(body),
    patch: (path: string, body: object) => request(app.getHttpServer()).patch(`/api/admin${path}`).set('cookie', cookie()).send(body),
    delete: (path: string) => request(app.getHttpServer()).delete(`/api/admin${path}`).set('cookie', cookie()),
  });
  const list = async (query = '') => (await as().get(`/vms?hostId=${hostId}${query}`).expect(200)).body;
  const byVmid = async (vmid: number) => (await list()).items.find((v: { vmid: number }) => v.vmid === vmid);
  const history = async (id: string) => (await as().get(`/vms/${id}/audit-log`).expect(200)).body.items as { event: string; via: string; details: Record<string, unknown> }[];

  it('is for admins only', async () => {
    await as(() => user).get('/vms').expect(403);
    await as(() => user).post('/vms/sync', {}).expect(403);
  });

  it('is empty until a sync, which records the sync per host', async () => {
    expect((await list()).items).toEqual([]);
    const status = (await as().get('/vms/sync').expect(200)).body;
    expect(status).toEqual({ intervalMinutes: 0, hosts: [expect.objectContaining({ hostName: 'pve1', syncedAt: null, ok: null })] });
  });

  it('"Sync now" mirrors the host\'s VMs and logs them as discovered', async () => {
    const res = await as().post('/vms/sync', { hostId }).expect(200);
    expect(res.body.results).toEqual([expect.objectContaining({ hostName: 'pve1', ok: true, total: 2, added: 2, removed: 0, changed: 0 })]);

    const page = await list('&sort=vmid');
    expect(page.items.map((v: { vmid: number; name: string; status: string }) => [v.vmid, v.name, v.status])).toEqual([
      [100, 'web1', 'running'],
      [101, 'app1', 'stopped'],
    ]);
    expect(page.items[0]).toMatchObject({
      hostName: 'pve1', cores: 2, memoryMib: 2048, diskMib: 32768, storage: 'local', bootDisk: 'scsi0',
      nics: [expect.objectContaining({ bridge: 'vmbr1', ipv4: '203.0.113.10/28', mac: 'BC:24:11:00:00:01' })],
    });
    expect((await history(page.items[0].id)).map((e) => [e.event, e.via])).toEqual([['discovered', 'sync']]);
    expect((await as().get('/vms/sync').expect(200)).body.hosts[0]).toMatchObject({ ok: true, error: null });
  });

  it('filters and searches', async () => {
    expect((await list('&status=running')).items.map((v: { name: string }) => v.name)).toEqual(['web1']);
    expect((await list('&search=app')).items.map((v: { name: string }) => v.name)).toEqual(['app1']);
    expect((await list('&search=101')).items.map((v: { name: string }) => v.name)).toEqual(['app1']);
  });

  it('a later sync picks up changes made outside virtman, and VMs that went away', async () => {
    pve.state.qemu[1].config.cores = 4;
    pve.state.qemu[1].status = 'running';
    const gone = pve.state.qemu.pop()!;
    pve.state.qemu.push({ ...gone, vmid: 102, name: 'app2', config: { ...gone.config, name: 'app2' } });
    const app1 = await byVmid(101);

    const res = await as().post('/vms/sync', {}).expect(200); // every enabled host
    expect(res.body.results[0]).toMatchObject({ added: 1, removed: 1, changed: 0 });
    expect(await byVmid(101)).toBeUndefined();
    expect((await history(app1.id)).map((e) => e.event)).toEqual(['vanished', 'discovered']);

    pve.state.qemu[1].config.cores = 8;
    const res2 = await as().post('/vms/sync', { hostId }).expect(200);
    expect(res2.body.results[0]).toMatchObject({ changed: 1 });
    const app2 = await byVmid(102);
    expect(app2.cores).toBe(8);
    expect((await history(app2.id))[0]).toMatchObject({ event: 'changed-externally', details: { cores: { from: 4, to: 8 } } });
  });

  it('records a failed sync without failing the request', async () => {
    const secret = pve.tokenSecret;
    pve.tokenSecret = 'wrong';
    const res = await as().post('/vms/sync', { hostId }).expect(200);
    pve.tokenSecret = secret;
    expect(res.body.results[0]).toMatchObject({ ok: false, error: expect.stringContaining('rejected the API token') });
    expect((await as().get(`/vms/sync?hostId=${hostId}`).expect(200)).body.hosts[0]).toMatchObject({ ok: false });
    // The mirror is kept as it was.
    expect((await list()).total).toBe(2);
  });

  it('offers storages, ISOs, bridges and the next VMID for the create form', async () => {
    const { options } = (await as().get(`/hosts/${hostId}/vm-options`).expect(200)).body;
    expect(options).toMatchObject({
      node: 'pve',
      nextVmid: 101,
      storages: [expect.objectContaining({ storage: 'local', type: 'dir' })],
      isos: [{ volid: 'local:iso/debian-13.iso', size: expect.any(Number) }],
      bridges: [expect.objectContaining({ name: 'vmbr0', cidr: '198.51.100.2/29' }), expect.objectContaining({ name: 'vmbr1', comments: 'routed /28' })],
    });
  });

  let created: { id: string; vmid: number };

  it('creates a VM on the node, mirrors it and logs it', async () => {
    pve.writes.length = 0;
    const res = await as()
      .post('/vms', {
        hostId, ownerId: bobId, name: 'db1', cores: 2, memoryMib: 2048, diskGib: 20, storage: 'local', bridge: 'vmbr1', vlan: 30,
        iso: 'local:iso/debian-13.iso', kvm: false, ipMode: 'static', ipv4: '203.0.113.12/28', gateway: '203.0.113.1',
      })
      .expect(201);
    created = res.body.vm;
    expect(res.body.startError).toBeNull();
    expect(res.body.vm).toMatchObject({
      vmid: 101, name: 'db1', status: 'stopped', cores: 2, memoryMib: 2048, diskMib: 20 * 1024, kvm: false, cloudInit: true,
      iso: 'local:iso/debian-13.iso', nics: [expect.objectContaining({ bridge: 'vmbr1', vlan: 30, ipv4: '203.0.113.12/28' })],
    });
    expect(pve.writes[0]).toMatchObject({
      method: 'POST',
      path: '/nodes/pve/qemu',
      params: expect.objectContaining({ vmid: '101', kvm: '0', scsi0: 'local:20,iothread=1', ide0: 'local:cloudinit', net0: 'virtio,bridge=vmbr1,tag=30,firewall=1' }),
    });
    expect(res.body.vm).toMatchObject({ ownerId: bobId, ownerEmail: 'bob@example.com' });
    expect((await history(created.id)).map((e) => [e.event, e.via])).toEqual([['created', 'admin']]);
  });

  it('refuses a VMID that is taken, with 409', async () => {
    const res = await as().post('/vms', { hostId, ownerId: bobId, vmid: 100, name: 'dup', storage: 'local', bridge: 'vmbr0' }).expect(409);
    expect(res.body.message).toContain('already exists');
  });

  it('refuses a VM without an owner, or for a user who doesn\'t exist, before anything reaches Proxmox', async () => {
    pve.writes.length = 0;
    await as().post('/vms', { hostId, name: 'x', storage: 'local', bridge: 'vmbr0' }).expect(400);
    const res = await as().post('/vms', { hostId, ownerId: '00000000-0000-4000-8000-000000000000', name: 'x', storage: 'local', bridge: 'vmbr0' }).expect(422);
    expect(res.body.message).toContain("doesn't exist");
    expect(pve.writes).toEqual([]);
  });

  it('refuses unsafe values before anything reaches Proxmox', async () => {
    pve.writes.length = 0;
    await as().post('/vms', { hostId, ownerId: bobId, name: 'x', storage: 'local', bridge: 'vmbr0,tag=5' }).expect(400);
    expect(pve.writes).toEqual([]);
  });

  it('edits a VM: only what changed, keeping the MAC; grows the disk; refuses shrinking', async () => {
    pve.writes.length = 0;
    const res = await as().patch(`/vms/${created.id}`, { cores: 4, memoryMib: 2048, bridge: 'vmbr0', vlan: null, diskGib: 30 }).expect(200);
    expect(res.body.vm).toMatchObject({ cores: 4, diskMib: 30 * 1024, nics: [expect.objectContaining({ bridge: 'vmbr0', vlan: null })] });
    expect(pve.writes.map((w) => [w.method, w.path, w.params])).toEqual([
      ['POST', `/nodes/pve/qemu/101/config`, { cores: '4', net0: 'virtio,bridge=vmbr0,firewall=1' }],
      ['PUT', `/nodes/pve/qemu/101/resize`, { disk: 'scsi0', size: '30G' }],
    ]);
    expect((await history(created.id))[0]).toMatchObject({ event: 'updated', details: { cores: { from: 2, to: 4 } } });

    const shrink = await as().patch(`/vms/${created.id}`, { diskGib: 10 }).expect(400);
    expect(shrink.body.message).toContain('only grow');
  });

  it('runs power actions and reports Proxmox refusals and failed tasks', async () => {
    let res = await as().post(`/vms/${created.id}/power`, { action: 'start' }).expect(200);
    expect(res.body).toMatchObject({ done: true, vm: { status: 'running' } });

    res = await as().post(`/vms/${created.id}/power`, { action: 'start' }).expect(422);
    expect(res.body.message).toContain('already running');

    res = await as().post(`/vms/${created.id}/power`, { action: 'stop' }).expect(200);
    expect(res.body.vm.status).toBe('stopped');

    pve.state.startError = 'KVM virtualisation configured, but not available';
    res = await as().post(`/vms/${created.id}/power`, { action: 'start' }).expect(422);
    pve.state.startError = null;
    expect(res.body.message).toContain('KVM virtualisation configured, but not available');

    expect((await history(created.id)).slice(0, 4).map((e) => [e.event, e.details.ok])).toEqual([
      ['started', false],
      ['stopped', true],
      ['started', false],
      ['started', true],
    ]);
  });

  it('won\'t delete a running VM; deletes a stopped one on the node and keeps its history', async () => {
    await as().post(`/vms/${created.id}/power`, { action: 'start' }).expect(200);
    const res = await as().delete(`/vms/${created.id}`).expect(409);
    expect(res.body.message).toContain('stop it first');

    await as().post(`/vms/${created.id}/power`, { action: 'stop' }).expect(200);
    pve.writes.length = 0;
    await as().delete(`/vms/${created.id}`).expect(204);
    expect(pve.writes).toEqual([{ method: 'DELETE', path: '/nodes/pve/qemu/101', params: { purge: '1', 'destroy-unreferenced-disks': '1' } }]);
    expect(pve.state.qemu.some((g) => g.vmid === 101)).toBe(false);
    await as().get(`/vms/${created.id}`).expect(404);
    expect((await history(created.id))[0].event).toBe('deleted');
  });

  it('refuses changes on a disabled host, and the worker skips it', async () => {
    await as().patch(`/hosts/${hostId}`, { enabled: false }).expect(200);
    const vm = await byVmid(100);
    const res = await as().post(`/vms/${vm.id}/power`, { action: 'stop' }).expect(400);
    expect(res.body.message).toContain('disabled');
    pve.writes.length = 0;
    pve.authHeaders.length = 0;
    await app.get(VmSyncWorker).run();
    expect(pve.authHeaders).toEqual([]);
    await as().patch(`/hosts/${hostId}`, { enabled: true }).expect(200);
  });

  it('the worker syncs every enabled host', async () => {
    pve.state.qemu[0].config.memory = '4096';
    await app.get(VmSyncWorker).run();
    expect((await byVmid(100)).memoryMib).toBe(4096);
    expect((await history((await byVmid(100)).id))[0]).toMatchObject({ event: 'changed-externally', via: 'sync', details: { memoryMib: { from: 2048, to: 4096 } } });
  });

  it('removes the mirror (not the history) with the host', async () => {
    const vm = await byVmid(100);
    await as().delete(`/hosts/${hostId}`).expect(204);
    expect((await as().get('/vms').expect(200)).body.total).toBe(0);
    expect((await history(vm.id)).length).toBeGreaterThan(0);
  });
});

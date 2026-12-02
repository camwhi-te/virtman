import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { UsersService } from '../src/users/users.service.js';
import { VmMetricsService } from '../src/vms/metrics/vm-metrics.service.js';
import { startFakeProxmox, type FakeProxmox } from './support/fake-proxmox.js';
import { createTestApp } from './support/test-app.js';

const password = 'correct horse battery staple';
const MiB = 1024 ** 2;

interface Point {
  t: string;
  cpu: number | null;
  memoryUsedMib: number | null;
  memoryTotalMib: number | null;
  netIn: number | null;
  netOut: number | null;
  diskRead: number | null;
  diskWrite: number | null;
}

/** Background samples, rollups, history and live reads of a VM's resource use, in both areas. */
describe('VM metrics (e2e)', () => {
  let app: INestApplication;
  let close: () => Promise<void>;
  let pve: FakeProxmox;
  let metrics: VmMetricsService;
  const cookies: Record<string, string> = {};
  const ids: Record<string, string> = {};
  let web1: string;
  let app1: string;

  const signIn = async (email: string) => {
    const res = await request(app.getHttpServer()).post('/api/auth/sign-in').send({ email, password });
    return ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('__Host-sid='))!.split(';')[0];
  };
  const get = (who: string, path: string) => request(app.getHttpServer()).get(`/api${path}`).set('cookie', cookies[who]);
  const lastPoint = (points: Point[]) => points.filter((p) => p.cpu !== null).at(-1);

  beforeAll(async () => {
    pve = await startFakeProxmox();
    pve.state.qemu = [
      {
        vmid: 100,
        name: 'web1',
        status: 'running',
        config: { name: 'web1', cores: 2, memory: '2048' },
        stats: { cpu: 0.25, cpus: 2, mem: 512 * MiB, maxmem: 2048 * MiB, uptime: 1000, netin: 0, netout: 0, diskread: 0, diskwrite: 0 },
      },
      { vmid: 101, name: 'app1', status: 'stopped', config: { name: 'app1', memory: '512' } },
    ];
    ({ app, close } = await createTestApp());
    metrics = app.get(VmMetricsService);
    const users = app.get(UsersService);
    for (const [name, role] of [['root', 'admin'], ['bob', 'user'], ['eve', 'user']] as const) {
      ids[name] = (await users.create({ email: `${name}@example.com`, password, role }, { actor: null, via: 'cli' })).id;
      cookies[name] = await signIn(`${name}@example.com`);
    }
    const host = await request(app.getHttpServer())
      .post('/api/admin/hosts')
      .set('cookie', cookies.root)
      .send({ name: 'pve1', url: pve.url, tokenId: pve.tokenId, tokenSecret: pve.tokenSecret, fingerprint: pve.fingerprint })
      .expect(201);
    await request(app.getHttpServer()).post('/api/admin/vms/sync').set('cookie', cookies.root).send({ hostId: host.body.host.id }).expect(200);
    [web1, app1] = (await get('root', '/admin/vms?sort=vmid').expect(200)).body.items.map((v: { id: string }) => v.id);
    await request(app.getHttpServer()).put(`/api/admin/vms/${web1}/owner`).set('cookie', cookies.root).send({ ownerId: ids.bob }).expect(200);
  });

  afterAll(async () => {
    await close();
    await pve.close();
  });

  it('has no history before anything was sampled', async () => {
    const res = await get('root', `/admin/vms/${web1}/metrics`).expect(200);
    expect(res.body).toMatchObject({ range: '1h', stepSeconds: 60 });
    expect(res.body.points.length).toBeGreaterThanOrEqual(60);
    expect(lastPoint(res.body.points)).toBeUndefined();
  });

  it('samples running VMs only, with rates from the second sample on', async () => {
    const first = await metrics.sampleAll();
    expect(first).toEqual([expect.objectContaining({ hostName: 'pve1', ok: true, sampled: 1 })]);

    await new Promise((r) => setTimeout(r, 1100));
    const vm = pve.state.qemu[0];
    vm.stats = { ...vm.stats, cpu: 0.75, uptime: 1001, netin: 10 * MiB, diskwrite: 4 * MiB };
    await metrics.sampleAll();

    const point = lastPoint((await get('root', `/admin/vms/${web1}/metrics?range=1h`).expect(200)).body.points)!;
    // Both samples usually land in one minute's bucket: CPU is their average, the rates come from the second.
    expect(point.cpu).toBeGreaterThanOrEqual(0.25);
    expect(point).toMatchObject({ memoryUsedMib: 512, memoryTotalMib: 2048, netOut: 0, diskRead: 0 });
    expect(point.netIn).toBeGreaterThan(0);
    expect(point.diskWrite).toBeGreaterThan(0);

    // The stopped VM has nothing.
    expect(lastPoint((await get('root', `/admin/vms/${app1}/metrics`).expect(200)).body.points)).toBeUndefined();
  });

  it('gives the owner the same history, and anyone else a 404', async () => {
    const admin = await get('root', `/admin/vms/${web1}/metrics?range=24h`).expect(200);
    const owner = await get('bob', `/vms/${web1}/metrics?range=24h`).expect(200);
    expect(owner.body.stepSeconds).toBe(300);
    expect(lastPoint(owner.body.points)).toEqual(lastPoint(admin.body.points));

    await get('eve', `/vms/${web1}/metrics`).expect(404);
    await get('eve', `/vms/${web1}/metrics/live`).expect(404);
    await get('bob', `/vms/${app1}/metrics`).expect(404);
    await get('bob', `/admin/vms/${web1}/metrics`).expect(403);
    await get('root', `/admin/vms/${web1}/metrics?range=1y`).expect(400);
  });

  it('reads live use from Proxmox, and reports a stopped VM as such', async () => {
    await new Promise((r) => setTimeout(r, 600)); // rates need readings at least 0.5 s apart
    const live = await get('bob', `/vms/${web1}/metrics/live`).expect(200);
    expect(live.body).toMatchObject({ status: 'running', cpu: 0.75, cpus: 2, memoryUsedMib: 512, memoryTotalMib: 2048, uptime: 1001 });
    // Rates against the worker's last sample: the counters haven't moved since.
    expect(live.body).toMatchObject({ netIn: 0, diskWrite: 0 });

    const stopped = await get('root', `/admin/vms/${app1}/metrics/live`).expect(200);
    expect(stopped.body).toMatchObject({ status: 'stopped', cpu: null, memoryUsedMib: null, netIn: null });
  });

  it('rolls finished hours up for the long ranges, once', async () => {
    const later = Date.now() + 2 * 3600_000;
    expect(await metrics.rollup(later)).toBe(1);
    expect(await metrics.rollup(later)).toBe(0);

    const week = await get('bob', `/vms/${web1}/metrics?range=7d`).expect(200);
    expect(week.body.stepSeconds).toBe(3600);
    const point = lastPoint(week.body.points)!;
    expect(point.cpu).toBeCloseTo(0.5);
    expect(point.memoryUsedMib).toBe(512);
  });
});

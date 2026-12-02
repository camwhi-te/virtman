import type { INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import type { Repository } from 'typeorm';
import { HostLogService } from '../src/hosts/host-log.service.js';
import { HostIp } from '../src/hosts/network/host-ip.entity.js';
import { HostNetwork } from '../src/hosts/network/host-network.entity.js';
import { UsersService } from '../src/users/users.service.js';
import { startFakeProxmox, type FakeProxmox } from './support/fake-proxmox.js';
import { createTestApp } from './support/test-app.js';

const password = 'correct horse battery staple';

/**
 * A node with a management bridge (vmbr0, the node has .2), a routed public
 * /28 on vmbr1 where the node has no address, and a private LAN on vmbr2.
 */
function hostingNode(pve: FakeProxmox) {
  pve.state.network = [
    { iface: 'eno1', type: 'eth', active: 1 },
    { iface: 'vmbr0', type: 'bridge', active: 1, cidr: '198.51.100.2/29', gateway: '198.51.100.1', bridge_ports: 'eno1' },
    { iface: 'vmbr1', type: 'bridge', active: 1, bridge_ports: 'none', comments: 'routed /28' },
    { iface: 'vmbr2', type: 'bridge', active: 1, cidr: '10.10.10.1/24' },
  ];
  pve.state.qemu = [
    {
      vmid: 101,
      name: 'web1',
      status: 'running',
      config: { agent: '1', net0: 'virtio=BC:24:11:00:00:01,bridge=vmbr1', ipconfig0: 'ip=203.0.113.10/28,gw=203.0.113.1' },
      agent: [
        { name: 'lo', 'ip-addresses': [{ 'ip-address-type': 'ipv4', 'ip-address': '127.0.0.1', prefix: 8 }] },
        {
          name: 'eth0',
          'hardware-address': 'bc:24:11:00:00:01',
          'ip-addresses': [
            { 'ip-address-type': 'ipv4', 'ip-address': '203.0.113.10', prefix: 28 },
            { 'ip-address-type': 'ipv4', 'ip-address': '203.0.113.11', prefix: 28 },
          ],
        },
      ],
    },
    {
      vmid: 102,
      name: 'quiet',
      status: 'running',
      config: { agent: 'enabled=1', net0: 'virtio=BC:24:11:00:00:02,bridge=vmbr2', ipconfig0: 'ip=10.10.10.20/24,gw=10.10.10.1' },
      agent: 'error',
    },
    { vmid: 9000, name: 'tmpl', status: 'stopped', template: 1, config: { net0: 'virtio=BC:24:11:00:00:90,bridge=vmbr1', ipconfig0: 'ip=203.0.113.14/28' } },
  ];
  pve.state.lxc = [
    {
      vmid: 201,
      name: 'db1',
      status: 'running',
      config: { hostname: 'db1', net0: 'name=eth0,bridge=vmbr2,hwaddr=BC:24:11:00:02:01,ip=dhcp,type=veth' },
      interfaces: [
        { name: 'lo', hwaddr: '00:00:00:00:00:00', inet: '127.0.0.1/8' },
        { name: 'eth0', hwaddr: 'bc:24:11:00:02:01', inet: '10.10.10.20/24' },
      ],
    },
  ];
}

describe('Admin: host network (e2e)', () => {
  let app: INestApplication;
  let close: () => Promise<void>;
  let pve: FakeProxmox;
  let admin: string;
  let hostId: string;

  beforeAll(async () => {
    pve = await startFakeProxmox();
    hostingNode(pve);
    ({ app, close } = await createTestApp());
    await app.get(UsersService).create({ email: 'root@example.com', password, role: 'admin' }, { actor: null, via: 'cli' });
    const signIn = await request(app.getHttpServer()).post('/api/auth/sign-in').send({ email: 'root@example.com', password });
    admin = ([] as string[]).concat(signIn.headers['set-cookie'] ?? []).find((c) => c.startsWith('__Host-sid='))!.split(';')[0];
    const host = await as().post('/hosts', {
      name: 'pve1',
      url: pve.url,
      tokenId: pve.tokenId,
      tokenSecret: pve.tokenSecret,
      fingerprint: pve.fingerprint,
    });
    hostId = host.body.host.id;
  });

  afterAll(async () => {
    await close();
    await pve.close();
  });

  const as = (cookie = admin) => ({
    get: (path: string) => request(app.getHttpServer()).get(`/api/admin${path}`).set('cookie', cookie),
    post: (path: string, body?: object) => request(app.getHttpServer()).post(`/api/admin${path}`).set('cookie', cookie).send(body),
    patch: (path: string, body: object) => request(app.getHttpServer()).patch(`/api/admin${path}`).set('cookie', cookie).send(body),
    delete: (path: string) => request(app.getHttpServer()).delete(`/api/admin${path}`).set('cookie', cookie),
  });
  const ips = async (query: string) =>
    (await as().get(`/hosts/${hostId}/ips?pageSize=100&${query}`).expect(200)).body as {
      items: { address: string; status: string; users: { kind: string; vmid?: number; source?: string }[]; reserved: boolean; note: string | null }[];
      total: number;
    };

  it('has no network until scanned, and lists no IPs before that', async () => {
    expect((await as().get(`/hosts/${hostId}/network`).expect(200)).body.network).toBeNull();
    await as().get(`/hosts/${hostId}/ips`).expect(404);
  });

  it('scans the node into a blueprint with usage per subnet', async () => {
    pve.authHeaders.length = 0;
    const res = await as().post(`/hosts/${hostId}/network/scan`).expect(200);
    const net = res.body.network;
    expect(net.node).toBe('pve');
    expect(net.interfaces.map((i: { name: string }) => i.name)).toEqual(['eno1', 'vmbr0', 'vmbr1', 'vmbr2']);
    expect(net.subnets).toEqual([
      expect.objectContaining({ cidr: '10.10.10.0/24', interface: 'vmbr2', source: 'host', used: 2, conflicts: 1 }),
      expect.objectContaining({ cidr: '198.51.100.0/29', interface: 'vmbr0', gateway: '198.51.100.1', used: 2, free: 4 }),
      expect.objectContaining({
        cidr: '203.0.113.0/28',
        interface: 'vmbr1',
        gateway: '203.0.113.1',
        hostAddress: null,
        source: 'guests',
        usable: 14,
        used: 3, // gateway, .10, .11
        free: 11,
      }),
    ]);
    expect(net.guests.map((g: { vmid: number }) => g.vmid)).toEqual([101, 102, 201]); // no template
    expect(net.warnings).toEqual([
      "VM 102 (quiet): the guest agent didn't answer, so only configured addresses are known.",
      '10.10.10.20 is used by VM 102 (quiet) and CT 201 (db1).',
    ]);
    // Only reads.
    expect(pve.authHeaders.length).toBeGreaterThan(0);

    const again = await as().get(`/hosts/${hostId}/network`).expect(200);
    expect(again.body.network.scannedAt).toBe(net.scannedAt);
  });

  it('lists addresses with what uses them, filtered', async () => {
    const all = await ips('subnet=203.0.113.0/28');
    expect(all.total).toBe(16);
    const by = (a: string) => all.items.find((r) => r.address === a)!;
    expect(by('203.0.113.0').status).toBe('network');
    expect(by('203.0.113.1').status).toBe('gateway');
    expect(by('203.0.113.10')).toMatchObject({ status: 'guest', users: [{ kind: 'qemu', vmid: 101, source: 'config' }] });
    expect(by('203.0.113.11')).toMatchObject({ status: 'guest', users: [{ kind: 'qemu', vmid: 101, source: 'runtime' }] });
    expect(by('203.0.113.14').status).toBe('free'); // the template's address doesn't count

    expect((await ips('subnet=203.0.113.5/28&status=free')).total).toBe(11); // any address in the subnet names it
    expect((await ips('status=conflict')).items.map((r) => r.address)).toEqual(['10.10.10.20']);
    expect((await ips('status=used&search=db1')).items.map((r) => r.address)).toEqual(['10.10.10.20']);
    expect((await ips('status=used&search=101')).items.map((r) => r.address)).toEqual(['203.0.113.10', '203.0.113.11']);
    await as().get(`/hosts/${hostId}/ips?subnet=192.0.2.0/24`).expect(400);
    await as().get(`/hosts/${hostId}/ips?status=bogus`).expect(400);
  });

  it('reserves and notes addresses, logging each change', async () => {
    const res = await as().patch(`/hosts/${hostId}/ips/203.0.113.12`, { reserved: true, note: '  customer 42  ' }).expect(200);
    expect(res.body.ip).toMatchObject({ address: '203.0.113.12', status: 'reserved', reserved: true, note: 'customer 42' });

    const net = (await as().get(`/hosts/${hostId}/network`).expect(200)).body.network;
    expect(net.subnets[2]).toMatchObject({ used: 3, reserved: 1, free: 10 });
    expect((await ips('status=reserved')).items.map((r) => r.address)).toEqual(['203.0.113.12']);

    // A note on an address in use is fine; it stays "guest".
    await as().patch(`/hosts/${hostId}/ips/203.0.113.10`, { note: 'web1 primary' }).expect(200);
    expect((await ips('status=noted')).items.map((r) => [r.address, r.status])).toEqual([
      ['203.0.113.10', 'guest'],
      ['203.0.113.12', 'reserved'],
    ]);

    // Releasing with a blank note removes virtman's record.
    await as().patch(`/hosts/${hostId}/ips/203.0.113.12`, { reserved: false, note: '' }).expect(200);
    expect(await app.get<Repository<HostIp>>(getRepositoryToken(HostIp)).countBy({ hostId, address: '203.0.113.12' })).toBe(0);

    await app.get(HostLogService).flush();
    const log = (await as().get(`/hosts/${hostId}/audit-log?event=ip-updated`).expect(200)).body.items;
    expect(log.map((e: { details: unknown }) => e.details)).toEqual([
      { address: '203.0.113.12', reserved: { from: true, to: false }, note: { from: 'customer 42', to: null } },
      { address: '203.0.113.10', note: { from: null, to: 'web1 primary' } },
      { address: '203.0.113.12', reserved: { from: false, to: true }, note: { from: null, to: 'customer 42' } },
    ]);

    await as().patch(`/hosts/${hostId}/ips/192.0.2.1`, { reserved: true }).expect(400);
    await as().patch(`/hosts/${hostId}/ips/not-an-ip`, { reserved: true }).expect(400);
    await as().patch(`/hosts/${hostId}/ips/203.0.113.13`, {}).expect(400);
  });

  it("keeps the old scan when the node can't be read", async () => {
    const old = pve.tokenSecret;
    pve.tokenSecret = 'rotated-elsewhere';
    try {
      const res = await as().post(`/hosts/${hostId}/network/scan`).expect(502);
      expect(res.body.message).toMatch(/rejected the API token/);
      expect((await as().get(`/hosts/${hostId}/network`).expect(200)).body.network.subnets).toHaveLength(3);
    } finally {
      pve.tokenSecret = old;
    }
  });

  it('is for admins only', async () => {
    const reg = await request(app.getHttpServer()).post('/api/auth/register').send({ email: 'u@example.com', password }).expect(201);
    const user = ([] as string[]).concat(reg.headers['set-cookie'] ?? []).find((c) => c.startsWith('__Host-sid='))!.split(';')[0];
    await as(user).get(`/hosts/${hostId}/network`).expect(403);
    await as(user).post(`/hosts/${hostId}/network/scan`).expect(403);
    await as(user).patch(`/hosts/${hostId}/ips/203.0.113.12`, { reserved: true }).expect(403);
  });

  it("goes with the host when it's removed", async () => {
    await as().patch(`/hosts/${hostId}/ips/203.0.113.13`, { reserved: true }).expect(200);
    await as().delete(`/hosts/${hostId}`).expect(204);
    expect(await app.get<Repository<HostNetwork>>(getRepositoryToken(HostNetwork)).countBy({ hostId })).toBe(0);
    expect(await app.get<Repository<HostIp>>(getRepositoryToken(HostIp)).countBy({ hostId })).toBe(0);
    await as().get(`/hosts/${hostId}/network`).expect(404);
  });
});

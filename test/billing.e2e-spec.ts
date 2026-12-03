import type { INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import type { Repository } from 'typeorm';
import { BillingOrder } from '../src/billing/orders/billing-order.entity.js';
import { LogBilling } from '../src/billing/log-billing.entity.js';
import { BillingSubscription } from '../src/billing/mirror/billing-subscription.entity.js';
import { StripeMirrorService } from '../src/billing/mirror/stripe-mirror.service.js';
import { StripeSyncService } from '../src/billing/mirror/stripe-sync.service.js';
import { LifecycleService } from '../src/billing/provisioning/lifecycle.service.js';
import { ProvisioningService } from '../src/billing/provisioning/provisioning.service.js';
import { STRIPE_CLIENT } from '../src/billing/stripe.client.js';
import { Exclusive } from '../src/database/exclusive.js';
import { HostIp } from '../src/hosts/network/host-ip.entity.js';
import { IpPoolsService } from '../src/hosts/network/ip-pools.service.js';
import { UsersService } from '../src/users/users.service.js';
import { createFakeStripe, type FakeStripe } from './support/fake-stripe.js';
import { startFakeProxmox, type FakeProxmox } from './support/fake-proxmox.js';
import { createTestApp } from './support/test-app.js';

const password = 'correct horse battery staple';
const SSH_KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGq9 bob@laptop';

/**
 * The store end to end, against a fake Stripe (with random latency on every
 * call, so concurrent requests interleave) and a fake Proxmox node: the
 * catalog, ordering, payment, provisioning, the lifecycle, and the races
 * between them.
 */
describe('Billing and the store (e2e)', () => {
  let app: INestApplication;
  let close: () => Promise<void>;
  let pve: FakeProxmox;
  let stripe: FakeStripe;
  let hostId: string;
  let packagePriceId: string;
  let addonId: string;
  let imageId: string;
  let orders: Repository<BillingOrder>;
  let logs: Repository<LogBilling>;
  let ips: Repository<HostIp>;
  const cookies: Record<string, string> = {};
  const ids: Record<string, string> = {};

  const signIn = async (email: string) => {
    const res = await request(app.getHttpServer()).post('/api/auth/sign-in').send({ email, password });
    return ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('__Host-sid='))!.split(';')[0];
  };
  const http = (who: string) => ({
    get: (path: string) => request(app.getHttpServer()).get(`/api${path}`).set('cookie', cookies[who]),
    post: (path: string, body?: object) => request(app.getHttpServer()).post(`/api${path}`).set('cookie', cookies[who]).send(body),
    patch: (path: string, body: object) => request(app.getHttpServer()).patch(`/api${path}`).set('cookie', cookies[who]).send(body),
    put: (path: string, body: object) => request(app.getHttpServer()).put(`/api${path}`).set('cookie', cookies[who]).send(body),
  });
  const admin = () => http('root');
  const addUser = async (name: string, role: 'user' | 'admin' = 'user') => {
    ids[name] = (await app.get(UsersService).create({ email: `${name}@example.com`, password, role }, { actor: null, via: 'cli' })).id;
    cookies[name] = await signIn(`${name}@example.com`);
  };
  const sync = () => app.get(StripeSyncService).pollEvents();
  const provision = () => app.get(ProvisioningService).kick();
  const events = (subjectId: string, event: string) => logs.countBy({ subjectId, event });
  const sessionOf = async (orderId: string) => (await orders.findOneByOrFail({ id: orderId })).checkoutSessionId!;

  /** Orders `who` a machine and pays for it; returns the order id once it's active. */
  const buy = async (who: string, hostname: string, extra: object = {}) => {
    const res = await http(who).post('/orders', { priceId: packagePriceId, imageId, hostname, sshKeys: SSH_KEY, ...extra }).expect(201);
    stripe.pay(await sessionOf(res.body.order.id));
    await http(who).get(`/orders/${res.body.order.id}`).expect(200);
    await provision();
    return res.body.order.id as string;
  };

  beforeAll(async () => {
    pve = await startFakeProxmox();
    pve.state.network = [
      { iface: 'eno1', type: 'eth', active: 1 },
      { iface: 'vmbr1', type: 'bridge', active: 1, cidr: '203.0.113.1/28', bridge_ports: 'eno1' },
    ];
    pve.state.qemu = [
      {
        vmid: 9000,
        name: 'debian-13',
        status: 'stopped',
        template: 1,
        config: {
          name: 'debian-13', template: 1, cores: 1, memory: '1024', ostype: 'l26', boot: 'order=scsi0',
          scsi0: 'local:base-9000-disk-0,size=4G', ide2: 'local:vm-9000-cloudinit,media=cdrom', net0: 'virtio=BC:24:11:00:90:00,bridge=vmbr1',
        },
      },
    ];
    stripe = createFakeStripe();
    ({ app, close } = await createTestApp((b) => b.overrideProvider(STRIPE_CLIENT).useValue(stripe.client)));
    orders = app.get(getRepositoryToken(BillingOrder));
    logs = app.get(getRepositoryToken(LogBilling));
    ips = app.get(getRepositoryToken(HostIp));
    await addUser('root', 'admin');
    await addUser('bob');
    await addUser('eve');

    hostId = (await admin().post('/admin/hosts', { name: 'pve1', url: pve.url, tokenId: pve.tokenId, tokenSecret: pve.tokenSecret, fingerprint: pve.fingerprint }).expect(201)).body.host.id;
    await admin().post('/admin/vms/sync', { hostId }).expect(200);
    await admin().post(`/admin/hosts/${hostId}/network/scan`).expect(200);
    await admin().put(`/admin/hosts/${hostId}/ip-pools`, { cidr: '203.0.113.0/28', bridge: 'vmbr1', gateway: '203.0.113.1' }).expect(200);
  });

  afterAll(async () => {
    await close();
    await pve.close();
  });

  describe('catalog', () => {
    it('admins make packages and add-ons in Stripe; the mirror follows', async () => {
      const pkg = await admin()
        .post('/admin/billing/packages', { name: 'Small', cores: 1, memoryMib: 1024, diskGib: 20, ipv4: 1, prices: [{ unitAmount: 500, interval: 'month' }, { unitAmount: 5000, interval: 'year' }] })
        .expect(201);
      expect(pkg.body.product).toMatchObject({ kind: 'package', name: 'Small', cores: 1, memoryMib: 1024, diskGib: 20, ipv4: 1, active: true });
      expect(pkg.body.product.prices).toHaveLength(2);
      packagePriceId = pkg.body.product.prices.find((p: { interval: string }) => p.interval === 'month').id;
      // The specs live in Stripe's metadata, so Stripe holds the whole catalog.
      expect(stripe.store.products.get(pkg.body.product.id)!.metadata).toMatchObject({ virtman_kind: 'package', virtman_cores: '1', virtman_memory_mib: '1024' });

      const addon = await admin()
        .post('/admin/billing/addons', { name: 'Extra IPv4', resource: 'ipv4', unitSize: 1, maxQuantity: 2, prices: [{ unitAmount: 200, interval: 'month' }] })
        .expect(201);
      addonId = addon.body.product.id;

      const image = await admin().post('/admin/billing/images', { name: 'Debian 13', family: 'debian', defaultUser: 'debian', templates: [{ hostId, vmid: 9000 }] }).expect(201);
      imageId = image.body.image.id;
      expect(image.body.image.templates).toEqual([expect.objectContaining({ hostName: 'pve1', vmid: 9000, templateName: 'debian-13' })]);
    });

    it('refuses a template that is not one', async () => {
      await admin().post('/admin/billing/images', { name: 'Nope', family: 'other', defaultUser: 'root', templates: [{ hostId, vmid: 12345 }] }).expect(422);
    });

    it('a dashboard edit comes back with the next sync', async () => {
      const id = stripe.store.prices.get(packagePriceId)!.product as string;
      await stripe.client.products.update(id, { name: 'Small (edited in Stripe)' });
      await sync();
      expect((await admin().get(`/admin/billing/products/${id}`).expect(200)).body.product.name).toBe('Small (edited in Stripe)');
    });

    it('two edits at once both land (no lost update)', async () => {
      const id = stripe.store.prices.get(packagePriceId)!.product as string;
      await Promise.all([admin().patch(`/admin/billing/products/${id}`, { name: 'Small' }).expect(200), admin().patch(`/admin/billing/products/${id}`, { sortOrder: 5 }).expect(200)]);
      expect((await admin().get(`/admin/billing/products/${id}`).expect(200)).body.product).toMatchObject({ name: 'Small', sortOrder: 5 });
    });

    it('the store lists what is for sale, without Stripe details', async () => {
      const res = await http('bob').get('/store/catalog').expect(200);
      expect(res.body.currency).toBe('gbp');
      expect(res.body.packages.map((p: { name: string }) => p.name)).toEqual(['Small']);
      expect(res.body.addons.map((p: { name: string }) => p.name)).toEqual(['Extra IPv4']);
      expect(res.body.images).toEqual([{ id: imageId, name: 'Debian 13', family: 'debian' }]);
      await http('bob').get('/admin/billing/products').expect(403);
    });
  });

  describe('ordering and provisioning', () => {
    let orderId: string;

    it('checks the order before taking payment', async () => {
      await http('bob').post('/orders', { priceId: packagePriceId, imageId, hostname: 'web1' }).expect(400); // no key or password
      await http('bob').post('/orders', { priceId: packagePriceId, imageId, hostname: 'web1', sshKeys: SSH_KEY, addons: [{ productId: addonId, quantity: 3 }] }).expect(422);
      const yearly = [...stripe.store.prices.values()].find((p) => p.recurring.interval === 'year')!.id;
      // The add-on has no yearly price: lines of one subscription must share a period.
      await http('bob').post('/orders', { priceId: yearly, imageId, hostname: 'web1', sshKeys: SSH_KEY, addons: [{ productId: addonId, quantity: 1 }] }).expect(422);
    });

    it('starts a Stripe Checkout for the order', async () => {
      const res = await http('bob')
        .post('/orders', { priceId: packagePriceId, imageId, hostname: 'web1', sshKeys: SSH_KEY, password: 'a-long-root-password', addons: [{ productId: addonId, quantity: 1 }] })
        .expect(201);
      orderId = res.body.order.id;
      expect(res.body.checkoutUrl).toMatch(/^https:\/\/checkout\.stripe\.test\//);
      expect(res.body.order).toMatchObject({ status: 'checkout', hostname: 'web1', amount: 700, spec: { cores: 1, memoryMib: 1024, diskGib: 20, ipv4: 2 } });
      expect(res.body.order).not.toHaveProperty('hostId');
      const created = stripe.calls.find((c) => c.method === 'checkout.sessions.create')!.args[0] as { line_items: unknown[]; client_reference_id: string };
      expect(created.client_reference_id).toBe(orderId);
      expect(created.line_items).toHaveLength(2);
      // The password is sealed, never stored as given.
      expect(JSON.stringify((await orders.findOneByOrFail({ id: orderId })).access)).not.toContain('a-long-root-password');
    });

    it('someone else cannot see it', async () => {
      await http('eve').get(`/orders/${orderId}`).expect(404);
      expect((await http('eve').get('/orders').expect(200)).body.total).toBe(0);
    });

    it('records payment exactly once and makes exactly one VM, however many ask at once', async () => {
      stripe.pay(await sessionOf(orderId));
      // The customer's browser polling, a sync and the worker, all at once.
      await Promise.all([
        ...Array.from({ length: 8 }, () => http('bob').get(`/orders/${orderId}`).expect(200)),
        sync(),
        sync(),
        provision(),
      ]);
      await provision();

      expect(await events(orderId, 'order.paid')).toBe(1);
      expect(await events(orderId, 'order.provisioned')).toBe(1);
      expect(pve.writes.filter((w) => w.path.endsWith('/clone'))).toHaveLength(1);

      const order = (await http('bob').get(`/orders/${orderId}`).expect(200)).body.order;
      expect(order).toMatchObject({ status: 'active', addresses: ['203.0.113.2', '203.0.113.3'], subscription: { status: 'active' } });
      expect(order.vmId).toEqual(expect.any(String));

      // The VM: the package's size, cloud-init with the key and both addresses, running.
      const vm = pve.state.qemu.find((g) => g.name === 'web1')!;
      expect(vm.status).toBe('running');
      expect(vm.config).toMatchObject({ cores: '1', memory: '1024', ciuser: 'debian', cipassword: 'a-long-root-password', ipconfig0: 'ip=203.0.113.2/28,gw=203.0.113.1', ipconfig1: 'ip=203.0.113.3/28' });
      expect(decodeURIComponent(String(vm.config.sshkeys))).toBe(SSH_KEY);
      expect(String(vm.config.scsi0)).toContain('size=20G');
      expect((await http('bob').get(`/vms/${order.vmId}`).expect(200)).body.vm).toMatchObject({ name: 'web1', suspendedAt: null });

      // The addresses are held for it, and the password is gone.
      expect((await ips.findBy({ hostId, note: `virtman order ${orderId}` })).map((i) => i.address).sort()).toEqual(['203.0.113.2', '203.0.113.3']);
      expect((await orders.findOneByOrFail({ id: orderId })).access.sealedPassword).toBeNull();
    });

    it('mirrors the subscription, invoice and payment for the admin area', async () => {
      const subs = (await admin().get('/admin/billing/subscriptions').expect(200)).body;
      expect(subs.items[0]).toMatchObject({ status: 'active', amount: 700, orderId, orderHostname: 'web1', userEmail: 'bob@example.com' });
      const invoices = (await admin().get(`/admin/billing/invoices?subscriptionId=${subs.items[0].id}`).expect(200)).body;
      expect(invoices.items[0]).toMatchObject({ status: 'paid', total: 700, userEmail: 'bob@example.com' });
      const payments = (await admin().get('/admin/billing/payments').expect(200)).body;
      expect(payments.items[0]).toMatchObject({ status: 'succeeded', amount: 700, invoiceId: invoices.items[0].id, methodBrand: 'visa', methodLast4: '4242' });
    });

    it('provisions an order once when several callers try at once', async () => {
      const res = await http('eve').post('/orders', { priceId: packagePriceId, imageId, hostname: 'eve-once', sshKeys: SSH_KEY }).expect(201);
      const id = res.body.order.id as string;
      stripe.pay(await sessionOf(id));
      // Paid, but not provisioned yet: recorded straight in the mirror and the order, without the worker.
      const order = await orders.findOneByOrFail({ id });
      await app.get(StripeMirrorService).refreshSubscription(stripe.store.sessions.get(order.checkoutSessionId!)!.subscription);
      await orders.update({ id }, { status: 'paid', subscriptionId: stripe.store.sessions.get(order.checkoutSessionId!)!.subscription, paidAt: new Date() });
      const clones = pve.writes.filter((w) => w.path.endsWith('/clone')).length;
      const provisioning = app.get(ProvisioningService);
      await Promise.all([provisioning.provision(id), provisioning.provision(id), provisioning.provision(id), provisioning.kick()]);
      expect(pve.writes.filter((w) => w.path.endsWith('/clone')).length - clones).toBe(1);
      expect(await events(id, 'order.provisioned')).toBe(1);
      expect((await orders.findOneByOrFail({ id })).status).toBe('active');
    });

    it('makes one Stripe customer per user, even for orders at once', async () => {
      await addUser('carol');
      const before = stripe.count('customers.create');
      await Promise.all(
        Array.from({ length: 4 }, (_, i) => http('carol').post('/orders', { priceId: packagePriceId, imageId, hostname: `c${i}`, sshKeys: SSH_KEY }).expect(201)),
      );
      expect(stripe.count('customers.create') - before).toBe(1);
      const carols = new Set((await orders.findBy({ userId: ids.carol })).map((o) => o.customerId));
      expect(carols.size).toBe(1);
    });

    it('abandoning an unpaid order expires its checkout', async () => {
      const res = await http('eve').post('/orders', { priceId: packagePriceId, imageId, hostname: 'eve1', sshKeys: SSH_KEY }).expect(201);
      const cancelled = await http('eve').post(`/orders/${res.body.order.id}/cancel`).expect(200);
      expect(cancelled.body.order).toMatchObject({ status: 'expired', checkoutUrl: null });
      expect(stripe.store.sessions.get(await sessionOf(res.body.order.id))!.status).toBe('expired');
      await http('eve').post(`/orders/${res.body.order.id}/cancel`).expect(409);
    });

    it('two orders paid at once get different addresses', async () => {
      await addUser('dan');
      pve.state.cloneDelayMs = 20;
      const [a, b] = await Promise.all([buy('dan', 'dan1'), buy('eve', 'eve2')]);
      pve.state.cloneDelayMs = 0;
      const [oa, ob] = await Promise.all([orders.findOneByOrFail({ id: a }), orders.findOneByOrFail({ id: b })]);
      expect(oa.status).toBe('active');
      expect(ob.status).toBe('active');
      expect(oa.addresses.filter((x) => ob.addresses.includes(x))).toEqual([]);
    });

    it('refuses to sell what no host has room for', async () => {
      await admin().put(`/admin/hosts/${hostId}/ip-pools`, { cidr: '203.0.113.0/28', bridge: 'vmbr1', gateway: '203.0.113.1', enabled: false }).expect(200);
      const res = await http('eve').post('/orders', { priceId: packagePriceId, imageId, hostname: 'eve3', sshKeys: SSH_KEY }).expect(409);
      expect(res.body.code).toBe('out-of-stock');
      await admin().put(`/admin/hosts/${hostId}/ip-pools`, { cidr: '203.0.113.0/28', bridge: 'vmbr1', gateway: '203.0.113.1', enabled: true }).expect(200);
    });
  });

  describe('lifecycle', () => {
    let orderId: string;
    let subId: string;
    let vmId: string;

    beforeAll(async () => {
      await addUser('fay');
      orderId = await buy('fay', 'fay1');
      const order = await orders.findOneByOrFail({ id: orderId });
      subId = order.subscriptionId!;
      vmId = order.vmId!;
    });

    it('suspends an unpaid VM once, however many passes run at once', async () => {
      stripe.setSubscriptionStatus(subId, 'past_due');
      await sync();
      const lifecycle = app.get(LifecycleService);
      await Promise.all([lifecycle.run(), lifecycle.run(), lifecycle.runOne(orderId)]);
      expect(await events(orderId, 'order.suspended')).toBe(1);
      const vm = (await http('fay').get(`/vms/${vmId}`).expect(200)).body.vm;
      expect(vm).toMatchObject({ status: 'stopped', suspendReason: 'unpaid' });
      expect(vm.suspendedAt).not.toBeNull();
    });

    it('the owner cannot start a suspended VM', async () => {
      const res = await http('fay').post(`/vms/${vmId}/power`, { action: 'start' }).expect(409);
      expect(res.body.code).toBe('suspended');
      expect(pve.state.qemu.find((g) => g.name === 'fay1')!.status).toBe('stopped');
    });

    it('paying again restores it', async () => {
      stripe.setSubscriptionStatus(subId, 'active');
      await sync();
      await app.get(LifecycleService).run();
      expect((await orders.findOneByOrFail({ id: orderId })).status).toBe('active');
      expect((await http('fay').get(`/vms/${vmId}`).expect(200)).body.vm).toMatchObject({ status: 'running', suspendedAt: null });
    });

    it("a start racing a suspension can't leave the VM running", async () => {
      await http('fay').post(`/vms/${vmId}/power`, { action: 'stop' }).expect(200);
      stripe.setSubscriptionStatus(subId, 'unpaid');
      await sync();
      // The start goes first, so its check runs before the suspension; the suspension lands while it's starting.
      const starting = http('fay').post(`/vms/${vmId}/power`, { action: 'start' }).then((r) => r);
      await new Promise((r) => setTimeout(r, 10));
      const [start] = await Promise.all([starting, app.get(LifecycleService).run()]);
      expect([200, 409]).toContain(start.status);
      // Whichever went first, the suspension's stop comes after any start.
      expect(pve.state.qemu.find((g) => g.name === 'fay1')!.status).toBe('stopped');
      expect((await http('fay').get(`/vms/${vmId}`).expect(200)).body.vm.suspendedAt).not.toBeNull();
    });

    it('cancelling suspends it with a deletion date, then deletes it and frees its addresses', async () => {
      await admin().post(`/admin/billing/subscriptions/${subId}/cancel`, { when: 'now' }).expect(200);
      let order = await orders.findOneByOrFail({ id: orderId });
      expect(order.status).toBe('suspended');
      expect(order.terminateAfter!.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
      expect((await http('fay').get(`/vms/${vmId}`).expect(200)).body.vm.suspendReason).toBe('cancelled');

      // The grace period passes.
      await orders.update({ id: orderId }, { terminateAfter: new Date(Date.now() - 1000) });
      await Promise.all([app.get(LifecycleService).run(), app.get(LifecycleService).runOne(orderId)]);
      order = await orders.findOneByOrFail({ id: orderId });
      expect(order.status).toBe('terminated');
      expect(await events(orderId, 'order.terminated')).toBe(1);
      expect(pve.state.qemu.some((g) => g.name === 'fay1')).toBe(false);
      await http('fay').get(`/vms/${vmId}`).expect(404);
      expect(await ips.countBy({ hostId, note: `virtman order ${orderId}` })).toBe(0);
    });
  });

  describe('races in the building blocks', () => {
    it('Exclusive runs read-modify-write transactions one at a time', async () => {
      const exclusive = app.get(Exclusive);
      const [order] = await orders.find({ take: 1 });
      await orders.update({ id: order.id }, { attempts: 0 });
      // Each reads the counter, waits, and writes it back plus one: interleaved, most increments would be lost.
      await Promise.all(
        Array.from({ length: 25 }, () =>
          exclusive.run(async (tx) => {
            const row = await tx.lock(BillingOrder, { id: order.id });
            await new Promise((r) => setTimeout(r, Math.random() * 3));
            await tx.manager.update(BillingOrder, { id: order.id }, { attempts: row!.attempts + 1 });
          }),
        ),
      );
      expect((await orders.findOneByOrFail({ id: order.id })).attempts).toBe(25);
    });

    it('a nested exclusive call joins the outer one instead of waiting forever', async () => {
      const exclusive = app.get(Exclusive);
      const result = await exclusive.run(() => exclusive.run(async () => 'joined'));
      expect(result).toBe('joined');
    });

    it('a failed exclusive transaction rolls back and does not block the next', async () => {
      const exclusive = app.get(Exclusive);
      const [order] = await orders.find({ take: 1 });
      const before = (await orders.findOneByOrFail({ id: order.id })).hostname;
      await expect(
        exclusive.run(async (tx) => {
          await tx.manager.update(BillingOrder, { id: order.id }, { hostname: 'rolled-back' });
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect((await orders.findOneByOrFail({ id: order.id })).hostname).toBe(before);
      await expect(exclusive.run(async () => 'next')).resolves.toBe('next');
    });

    it('reservations never hand out the same address twice', async () => {
      const pools = app.get(IpPoolsService);
      const results = await Promise.all(Array.from({ length: 20 }, (_, i) => pools.reserve(hostId, 1, `race ${i}`)));
      const got = results.filter((r) => r !== null).flatMap((r) => r!.addresses);
      expect(got.length).toBeGreaterThan(0);
      expect(new Set(got).size).toBe(got.length);
      // Everything left was handed out: the losers found no room, they didn't share.
      expect((await pools.list(hostId))[0].free).toBe(0);
      for (let i = 0; i < 20; i++) await pools.release(hostId, `race ${i}`);
    });

    it('a stale read of a Stripe object never overwrites a newer one', async () => {
      const mirror = app.get(StripeMirrorService);
      const subs = app.get<Repository<BillingSubscription>>(getRepositoryToken(BillingSubscription));
      const [row] = await subs.find({ take: 1 });
      const object = await stripe.client.subscriptions.retrieve(row.id);
      const newer = await mirror.applySubscription({ ...object, status: 'past_due' }, new Date(Date.now() + 60_000));
      expect(newer.stale).toBe(false);
      const older = await mirror.applySubscription({ ...object, status: 'active' }, new Date());
      expect(older.stale).toBe(true);
      expect((await subs.findOneByOrFail({ id: row.id })).status).toBe('past_due');
      await mirror.applySubscription(object, new Date(Date.now() + 120_000));
    });

    it('two refunds at once refund once', async () => {
      const payment = (await admin().get('/admin/billing/payments?status=succeeded').expect(200)).body.items[0];
      const before = stripe.count('refunds.create');
      const results = await Promise.all([admin().post(`/admin/billing/payments/${payment.id}/refund`, {}), admin().post(`/admin/billing/payments/${payment.id}/refund`, {})]);
      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409]);
      expect(stripe.count('refunds.create') - before).toBe(1);
      expect((await admin().get(`/admin/billing/payments/${payment.id}`).expect(200)).body.payment).toMatchObject({ refunded: true, amountRefunded: payment.amount });
    });

    it('an order left mid-provisioning by a restart is failed for an admin, not retried blindly', async () => {
      const [order] = await orders.find({ where: { status: 'active' }, take: 1 });
      await orders.update({ id: order.id }, { status: 'provisioning' });
      expect(await app.get(ProvisioningService).recoverInterrupted()).toBe(1);
      expect(await orders.findOneByOrFail({ id: order.id })).toMatchObject({ status: 'failed', attempts: 3 });
      // Not picked up again by the worker.
      await provision();
      expect((await orders.findOneByOrFail({ id: order.id })).status).toBe('failed');
      await orders.update({ id: order.id }, { status: 'active', error: null });
    });
  });
});

import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, type Repository } from 'typeorm';
import { KeyedMutex } from '../../common/keyed-mutex.js';
import { Exclusive } from '../../database/exclusive.js';
import { HostNetworkService } from '../../hosts/network/host-network.service.js';
import { IpPoolsService, type Reservation } from '../../hosts/network/ip-pools.service.js';
import { SecretBox } from '../../hosts/secret-box.js';
import type { VmChangeSource } from '../../vms/vm-log.service.js';
import { VmsService } from '../../vms/vms.service.js';
import { BillingLogService, SYSTEM_SOURCE, type BillingSource } from '../billing-log.service.js';
import { OsImage } from '../catalog/os-image.entity.js';
import { BillingSubscription } from '../mirror/billing-subscription.entity.js';
import { BillingOrder } from '../orders/billing-order.entity.js';
import { PlacementService, type HostCandidate } from './placement.service.js';

/** Attempts the worker makes on its own before leaving a failed order to an admin. */
export const MAX_ATTEMPTS = 3;
/** How long after a failure the worker tries again: 2, then 8 minutes. */
const retryDelayMs = (attempts: number) => 2 * 60_000 * 4 ** Math.max(0, attempts - 1);
/** Subscription states a VM is made for. */
const PAYING = ['active', 'trialing'];

export const BILLING_VM_SOURCE: VmChangeSource = { actor: null, via: 'billing' };

/** The holder name of an order's IP reservation. */
export const orderHolder = (orderId: string) => `order ${orderId}`;

/**
 * Makes the VMs paid orders are for: picks a host, reserves addresses, clones
 * the OS image's template there with the order's spec and cloud-init, and
 * starts it.
 *
 * Exactly-once: an order is claimed (`paid` → `provisioning`) in an exclusive
 * transaction with its row locked, so however many callers ask (the worker,
 * a customer reloading the order page), only one makes its VM. Placement and
 * reservation run one at a time (`placement`), so two orders can't both count
 * the same free memory. Orders run through one queue, oldest paid first.
 */
@Injectable()
export class ProvisioningService {
  private readonly logger = new Logger(ProvisioningService.name);
  private draining: Promise<void> | null = null;
  private again = false;
  private readonly placement = new KeyedMutex();

  constructor(
    @InjectRepository(BillingOrder) private readonly orders: Repository<BillingOrder>,
    @InjectRepository(BillingSubscription) private readonly subscriptions: Repository<BillingSubscription>,
    @InjectRepository(OsImage) private readonly images: Repository<OsImage>,
    private readonly hosts: PlacementService,
    private readonly pools: IpPoolsService,
    private readonly networks: HostNetworkService,
    private readonly vms: VmsService,
    private readonly secrets: SecretBox,
    private readonly exclusive: Exclusive,
    private readonly log: BillingLogService,
  ) {}

  /**
   * Works through every order that's due, in the background. Calls while it's
   * running make it go round once more, so nothing is missed.
   */
  kick(): Promise<void> {
    if (this.draining) {
      this.again = true;
      return this.draining;
    }
    this.draining = (async () => {
      do {
        this.again = false;
        for (const id of await this.due()) await this.provision(id).catch((e: unknown) => this.logger.error(`Provisioning order ${id} failed`, e as Error));
      } while (this.again);
    })().finally(() => {
      this.draining = null;
    });
    return this.draining;
  }

  /** Paid orders, and failed ones whose next automatic attempt is due. */
  private async due(): Promise<string[]> {
    const now = Date.now();
    const rows = await this.orders.find({
      where: [{ status: 'paid' }, { status: 'failed', attempts: LessThan(MAX_ATTEMPTS) }],
      select: { id: true, status: true, attempts: true, updatedAt: true, paidAt: true },
      order: { paidAt: 'ASC' },
    });
    return rows.filter((o) => o.status === 'paid' || o.updatedAt.getTime() + retryDelayMs(o.attempts) <= now).map((o) => o.id);
  }

  /** Puts a failed order back in the queue with fresh attempts (an admin's Retry). */
  async retry(orderId: string, source: BillingSource): Promise<boolean> {
    const retried = await this.exclusive.run(async (tx) => {
      const order = await tx.lock(BillingOrder, { id: orderId });
      if (order?.status !== 'failed') return false;
      await tx.manager.update(BillingOrder, { id: orderId }, { status: 'paid', attempts: 0, updatedAt: new Date() });
      return true;
    });
    if (retried) {
      await this.log.record({ event: 'order.retried', subject: { type: 'order', id: orderId }, source });
      void this.kick();
    }
    return retried;
  }

  /**
   * At start-up: orders left `provisioning` by a stop or crash. Their clone
   * may be half-made, so they're failed for an admin to check, not retried.
   */
  async recoverInterrupted(): Promise<number> {
    const stuck = await this.orders.find({ where: { status: 'provisioning' }, select: { id: true, userId: true } });
    for (const order of stuck) {
      const { affected } = await this.orders.update(
        { id: order.id, status: 'provisioning' },
        {
          status: 'failed',
          attempts: MAX_ATTEMPTS,
          error: 'Interrupted by a restart while the VM was being made: check the host for a half-made VM, then retry',
          updatedAt: new Date(),
        },
      );
      if (affected) await this.log.record({ event: 'order.interrupted', subject: { type: 'order', id: order.id }, userId: order.userId, source: SYSTEM_SOURCE });
    }
    return stuck.length;
  }

  /** Claims and provisions one order; does nothing if it isn't due (someone else has it, or it isn't paid for). */
  async provision(orderId: string): Promise<void> {
    const order = await this.claim(orderId);
    if (!order) return;
    let reservation: Reservation | null = null;
    let madeVmId: string | null = null;
    try {
      const image = await this.images.findOneBy({ id: order.imageId });
      if (!image) throw new Error(`The OS image ${order.imageName} no longer exists`);

      const placed = await this.place(order);
      reservation = placed.reservation;
      const vm = await this.vms.cloneFromTemplate(
        placed.host.hostId,
        placed.host.template,
        order.userId!,
        {
          name: order.hostname,
          cores: order.spec.cores,
          memoryMib: order.spec.memoryMib,
          diskGib: order.spec.diskGib,
          ciuser: image.defaultUser,
          password: order.access.sealedPassword ? this.secrets.open(order.access.sealedPassword, order.id) : null,
          sshKeys: order.access.sshKeys,
          nics: reservation.addresses.map((address, i) => ({
            bridge: reservation!.pool.bridge,
            vlan: reservation!.pool.vlan,
            ipv4: `${address}/${reservation!.prefix}`,
            gateway: i === 0 ? reservation!.pool.gateway : null,
          })),
          description: `Order ${order.id} (${order.packageName})`,
        },
        BILLING_VM_SOURCE,
      );
      madeVmId = vm.id;

      await this.exclusive.run(async (tx) => {
        const current = await tx.lock(BillingOrder, { id: order.id });
        await tx.manager.update(BillingOrder, { id: order.id }, {
          // Still ours unless something moved it on meanwhile; the lifecycle takes it from here.
          status: current?.status === 'provisioning' ? 'active' : current!.status,
          vmId: vm.id,
          provisionedAt: new Date(),
          error: null,
          // The password has been given to cloud-init: virtman doesn't keep it.
          access: { ...order.access, sealedPassword: null },
          updatedAt: new Date(),
        });
      });
      await this.log.record({
        event: 'order.provisioned',
        subject: { type: 'order', id: order.id },
        userId: order.userId,
        source: SYSTEM_SOURCE,
        details: { vmId: vm.id, vmid: vm.vmid, hostId: placed.host.hostId, host: placed.host.hostName, addresses: reservation.addresses },
      });
      // Let the network page see the new guest; not needed for anything else.
      void this.networks.scan(placed.host.hostId).catch(() => undefined);
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
      if (madeVmId) {
        // The VM exists (only recording it failed): keep its addresses, and record it.
        await this.orders.update({ id: order.id, status: 'provisioning' }, { status: 'active', vmId: madeVmId, provisionedAt: new Date(), updatedAt: new Date() }).catch(() => undefined);
        this.logger.error(`Order ${order.id}: VM ${madeVmId} was made but recording it failed: ${message}`);
        return;
      }
      if (reservation) await this.pools.release(reservation.hostId, orderHolder(order.id));
      await this.orders.update(
        { id: order.id, status: 'provisioning' },
        { status: 'failed', error: message, hostId: null, addresses: [], updatedAt: new Date() },
      );
      await this.log.record({ event: 'order.failed', subject: { type: 'order', id: order.id }, userId: order.userId, source: SYSTEM_SOURCE, details: { error: message, attempt: order.attempts } });
      this.logger.warn(`Order ${order.id} (${order.hostname}) failed to provision: ${message}`);
    }
  }

  /**
   * `paid` (or a due `failed`) → `provisioning`, with its row locked. Only for
   * a paying subscription and an owner who still exists. Null: not ours to do.
   */
  private claim(orderId: string): Promise<BillingOrder | null> {
    return this.exclusive.run(async (tx) => {
      const order = await tx.lock(BillingOrder, { id: orderId });
      if (!order || !order.userId || order.vmId) return null;
      if (order.status !== 'paid' && !(order.status === 'failed' && order.attempts < MAX_ATTEMPTS)) return null;
      const sub = order.subscriptionId ? await tx.manager.findOneBy(BillingSubscription, { id: order.subscriptionId }) : null;
      if (!sub || !PAYING.includes(sub.status)) return null;
      const claimed = { status: 'provisioning' as const, attempts: order.attempts + 1, error: null, updatedAt: new Date() };
      await tx.manager.update(BillingOrder, { id: orderId }, claimed);
      return { ...order, ...claimed };
    });
  }

  /**
   * Picks a host and reserves the order's addresses there, one order at a
   * time. Each host's network is re-scanned first, so an address a guest
   * took since the last scan isn't handed out. Records the host on the
   * order, so placements after this one count its memory.
   */
  private place(order: BillingOrder): Promise<{ host: HostCandidate; reservation: Reservation }> {
    return this.placement.run('placement', async () => {
      const needs = { imageId: order.imageId, memoryMib: order.spec.memoryMib, ipv4: order.spec.ipv4 };
      const tried: string[] = [];
      for (;;) {
        const [host] = await this.hosts.candidates(needs, tried);
        if (!host) throw new Error(`No host has room for it: ${order.spec.memoryMib} MiB of memory, ${order.spec.ipv4} IPv4 address(es) and the ${order.imageName} template`);
        tried.push(host.hostId);
        try {
          await this.networks.scan(host.hostId);
        } catch (error) {
          this.logger.warn(`Couldn't scan ${host.hostName} before placing order ${order.id}: ${error instanceof Error ? error.message : String(error)}`);
          continue;
        }
        const reservation = await this.pools.reserve(host.hostId, order.spec.ipv4, orderHolder(order.id));
        if (!reservation) continue;
        await this.orders.update({ id: order.id, status: 'provisioning' }, { hostId: host.hostId, addresses: reservation.addresses, updatedAt: new Date() });
        return { host, reservation };
      }
    });
  }

  /** Whether the store could place this order now (before taking payment). */
  async hasRoom(needs: { imageId: string; memoryMib: number; ipv4: number }): Promise<boolean> {
    return (await this.hosts.candidates(needs)).length > 0;
  }
}

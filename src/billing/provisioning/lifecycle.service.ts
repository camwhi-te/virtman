import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Not, IsNull, type Repository } from 'typeorm';
import type { Env } from '../../config/env.js';
import { Exclusive } from '../../database/exclusive.js';
import { IpPoolsService } from '../../hosts/network/ip-pools.service.js';
import { Vm } from '../../vms/vm.entity.js';
import { VmsService } from '../../vms/vms.service.js';
import { BillingLogService, SYSTEM_SOURCE } from '../billing-log.service.js';
import { BillingSubscription } from '../mirror/billing-subscription.entity.js';
import { BillingOrder } from '../orders/billing-order.entity.js';
import { decideLifecycle, type LifecycleDecision } from './lifecycle.js';
import { BILLING_VM_SOURCE, orderHolder } from './provisioning.service.js';

export interface LifecycleResult {
  suspended: number;
  unsuspended: number;
  terminated: number;
  cancelled: number;
  failed: number;
}

/**
 * Applies the lifecycle rules (lifecycle.ts) to every order with a
 * subscription: suspends unpaid VMs, restores paid ones, deletes cancelled
 * ones after their grace period.
 *
 * Each decision is made again inside an exclusive transaction with the
 * order's row locked, from fresh rows, and the order's new state is written
 * there; the VM is changed after (Proxmox is never waited on inside a
 * transaction). Deleting is the exception: the VM goes first and the order is
 * marked after, so a failed delete is simply tried again next time.
 * Runs never overlap.
 */
@Injectable()
export class LifecycleService {
  private readonly logger = new Logger(LifecycleService.name);
  private running: Promise<LifecycleResult> | null = null;

  constructor(
    @InjectRepository(BillingOrder) private readonly orders: Repository<BillingOrder>,
    private readonly vms: VmsService,
    private readonly pools: IpPoolsService,
    private readonly exclusive: Exclusive,
    private readonly log: BillingLogService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  run(): Promise<LifecycleResult> {
    this.running ??= this.pass().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** One order now (after an admin changes its subscription, say). */
  async runOne(orderId: string): Promise<LifecycleDecision> {
    if (!(await this.orders.existsBy({ id: orderId }))) throw new NotFoundException('Order not found');
    // Waits for a pass in progress, so the two don't act on the same order at once.
    await this.running?.catch(() => undefined);
    return this.apply(orderId);
  }

  private async pass(): Promise<LifecycleResult> {
    const result: LifecycleResult = { suspended: 0, unsuspended: 0, terminated: 0, cancelled: 0, failed: 0 };
    const orders = await this.orders.find({
      where: { subscriptionId: Not(IsNull()), status: In(['paid', 'failed', 'active', 'suspended']) },
      select: { id: true },
    });
    for (const { id } of orders) {
      try {
        const done = await this.apply(id);
        if (done.kind === 'suspend') result.suspended++;
        if (done.kind === 'unsuspend') result.unsuspended++;
        if (done.kind === 'terminate') result.terminated++;
        if (done.kind === 'cancel') result.cancelled++;
      } catch (error) {
        result.failed++;
        this.logger.error(`Billing lifecycle failed for order ${id}`, error as Error);
      }
    }
    return result;
  }

  private async apply(orderId: string): Promise<LifecycleDecision> {
    const graceDays = this.config.get('BILLING_TERMINATE_AFTER_DAYS', { infer: true });
    const decided = await this.exclusive.run(async (tx) => {
      const order = await tx.lock(BillingOrder, { id: orderId });
      if (!order) return null;
      const sub = order.subscriptionId ? await tx.manager.findOneBy(BillingSubscription, { id: order.subscriptionId }) : null;
      const vm = order.vmId ? await tx.manager.findOne(Vm, { where: { id: order.vmId }, select: { id: true, suspendedAt: true } }) : null;
      const decision = decideLifecycle({ order, subscription: sub, vmSuspended: !!vm?.suspendedAt, now: new Date(), graceDays });
      const now = new Date();
      switch (decision.kind) {
        case 'suspend':
          await tx.manager.update(BillingOrder, { id: orderId }, { status: 'suspended', suspendedAt: order.suspendedAt ?? now, terminateAfter: decision.terminateAfter, updatedAt: now });
          break;
        case 'unsuspend':
          await tx.manager.update(BillingOrder, { id: orderId }, { status: 'active', suspendedAt: null, terminateAfter: null, updatedAt: now });
          break;
        case 'cancel':
          await tx.manager.update(BillingOrder, { id: orderId }, { status: 'cancelled', updatedAt: now });
          break;
      }
      return { order, decision, subStatus: sub?.status ?? null };
    });
    if (!decided) return { kind: 'none' };
    const { order, decision, subStatus } = decided;
    const subject = { type: 'order' as const, id: order.id };

    switch (decision.kind) {
      case 'suspend':
        await this.vms.suspend(order.vmId!, decision.reason, BILLING_VM_SOURCE);
        await this.log.record({ event: 'order.suspended', subject, userId: order.userId, source: SYSTEM_SOURCE, details: { reason: decision.reason, subscription: subStatus, terminateAfter: decision.terminateAfter } });
        break;
      case 'unsuspend':
        await this.vms.unsuspend(order.vmId!, BILLING_VM_SOURCE);
        await this.log.record({ event: 'order.unsuspended', subject, userId: order.userId, source: SYSTEM_SOURCE, details: { subscription: subStatus } });
        break;
      case 'cancel':
        if (order.hostId) await this.pools.release(order.hostId, orderHolder(order.id));
        await this.log.record({ event: 'order.cancelled', subject, userId: order.userId, source: SYSTEM_SOURCE, details: { subscription: subStatus } });
        break;
      case 'terminate': {
        const vm = order.vmId ? await this.vms.get(order.vmId).catch(() => null) : null;
        if (vm) await this.vms.destroy(vm.id, BILLING_VM_SOURCE);
        const marked = await this.exclusive.run(async (tx) => {
          const current = await tx.lock(BillingOrder, { id: order.id });
          if (current?.status !== 'suspended') return false;
          await tx.manager.update(BillingOrder, { id: order.id }, { status: 'terminated', terminatedAt: new Date(), updatedAt: new Date() });
          return true;
        });
        if (order.hostId) await this.pools.release(order.hostId, orderHolder(order.id));
        if (marked) await this.log.record({ event: 'order.terminated', subject, userId: order.userId, source: SYSTEM_SOURCE, details: { vmId: order.vmId, vmName: vm?.name ?? null } });
        break;
      }
    }
    return decision;
  }
}

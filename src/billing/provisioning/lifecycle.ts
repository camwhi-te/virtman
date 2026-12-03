import type { BillingOrder } from '../orders/billing-order.entity.js';

/** What should happen to an order, given its subscription. */
export type LifecycleDecision =
  | { kind: 'none' }
  /** Lock the VM: `unpaid` (can come back) or `cancelled` (will be deleted at `terminateAfter`). */
  | { kind: 'suspend'; reason: 'unpaid' | 'cancelled'; terminateAfter: Date | null }
  /** Paid again: unlock the VM. */
  | { kind: 'unsuspend' }
  /** Cancelled and past its grace: delete the VM. */
  | { kind: 'terminate' }
  /** The subscription ended before there was a VM. */
  | { kind: 'cancel' };

export interface LifecycleInput {
  order: Pick<BillingOrder, 'status' | 'vmId' | 'terminateAfter'>;
  /** The subscription's status, or null when it isn't mirrored (yet). */
  subscription: { status: string; endedAt: Date | null } | null;
  /** The order's VM is marked suspended. */
  vmSuspended: boolean;
  now: Date;
  graceDays: number;
}

const PAYING = new Set(['active', 'trialing']);
const OVERDUE = new Set(['past_due', 'unpaid', 'paused']);

/**
 * The billing lifecycle rules, pure:
 * - paying (active, trialing): a suspended VM is unsuspended;
 * - overdue (past_due, unpaid, paused): an active VM is suspended as unpaid;
 * - canceled: the VM is suspended as cancelled with a deletion date (the
 *   end + grace days), and deleted once that's passed; with no VM yet the
 *   order is cancelled;
 * - incomplete_expired (the first payment never came): cancelled.
 * Orders still at checkout, being made, or finished are left alone.
 * A suspended order whose VM lost its mark (a failed earlier attempt) is suspended again.
 */
export function decideLifecycle({ order, subscription, vmSuspended, now, graceDays }: LifecycleInput): LifecycleDecision {
  if (!subscription) return { kind: 'none' };
  const { status } = order;
  if (status === 'checkout' || status === 'expired' || status === 'provisioning' || status === 'terminated' || status === 'cancelled') {
    return { kind: 'none' };
  }
  const hasVm = !!order.vmId;
  const sub = subscription.status;

  if (PAYING.has(sub)) {
    return status === 'suspended' && hasVm ? { kind: 'unsuspend' } : { kind: 'none' };
  }

  if (OVERDUE.has(sub)) {
    if (!hasVm) return { kind: 'none' };
    if (status === 'active' || (status === 'suspended' && !vmSuspended)) return { kind: 'suspend', reason: 'unpaid', terminateAfter: null };
    return { kind: 'none' };
  }

  if (sub === 'canceled' || sub === 'incomplete_expired') {
    if (!hasVm) return status === 'paid' || status === 'failed' || status === 'active' || status === 'suspended' ? { kind: 'cancel' } : { kind: 'none' };
    if (order.terminateAfter) {
      if (order.terminateAfter.getTime() <= now.getTime()) return { kind: 'terminate' };
      return vmSuspended ? { kind: 'none' } : { kind: 'suspend', reason: 'cancelled', terminateAfter: order.terminateAfter };
    }
    const ended = subscription.endedAt ?? now;
    return { kind: 'suspend', reason: 'cancelled', terminateAfter: new Date(ended.getTime() + graceDays * 86_400_000) };
  }

  // incomplete: the first payment is still being made.
  return { kind: 'none' };
}

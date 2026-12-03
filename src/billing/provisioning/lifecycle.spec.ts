import { decideLifecycle, type LifecycleInput } from './lifecycle.js';

const now = new Date('2026-12-03T12:00:00Z');
const day = 86_400_000;

function input(over: { status?: string; vmId?: string | null; terminateAfter?: Date | null; sub?: string | null; endedAt?: Date | null; vmSuspended?: boolean }): LifecycleInput {
  return {
    order: {
      status: (over.status ?? 'active') as LifecycleInput['order']['status'],
      vmId: over.vmId === undefined ? 'vm-1' : over.vmId,
      terminateAfter: over.terminateAfter ?? null,
    },
    subscription: over.sub === null ? null : { status: over.sub ?? 'active', endedAt: over.endedAt ?? null },
    vmSuspended: over.vmSuspended ?? false,
    now,
    graceDays: 7,
  };
}

describe('decideLifecycle', () => {
  it('leaves a paid-up active VM alone', () => {
    expect(decideLifecycle(input({}))).toEqual({ kind: 'none' });
  });

  it('waits for a subscription it has not mirrored yet', () => {
    expect(decideLifecycle(input({ sub: null, status: 'suspended' }))).toEqual({ kind: 'none' });
  });

  it.each(['past_due', 'unpaid', 'paused'])('suspends an active VM when the subscription is %s', (sub) => {
    expect(decideLifecycle(input({ sub }))).toEqual({ kind: 'suspend', reason: 'unpaid', terminateAfter: null });
  });

  it('does not suspend twice, but repairs a suspended order whose VM lost its mark', () => {
    expect(decideLifecycle(input({ sub: 'past_due', status: 'suspended', vmSuspended: true }))).toEqual({ kind: 'none' });
    expect(decideLifecycle(input({ sub: 'past_due', status: 'suspended', vmSuspended: false }))).toMatchObject({ kind: 'suspend', reason: 'unpaid' });
  });

  it('unsuspends once paid again', () => {
    expect(decideLifecycle(input({ sub: 'active', status: 'suspended', vmSuspended: true }))).toEqual({ kind: 'unsuspend' });
  });

  it('schedules deletion a grace period after a cancelled subscription ended', () => {
    const endedAt = new Date(now.getTime() - day);
    expect(decideLifecycle(input({ sub: 'canceled', endedAt }))).toEqual({
      kind: 'suspend',
      reason: 'cancelled',
      terminateAfter: new Date(endedAt.getTime() + 7 * day),
    });
  });

  it('keeps the deletion date once set, and deletes after it', () => {
    const later = new Date(now.getTime() + day);
    expect(decideLifecycle(input({ sub: 'canceled', status: 'suspended', terminateAfter: later, vmSuspended: true }))).toEqual({ kind: 'none' });
    expect(decideLifecycle(input({ sub: 'canceled', status: 'suspended', terminateAfter: now, vmSuspended: true }))).toEqual({ kind: 'terminate' });
  });

  it('moves an unpaid suspension to a cancelled one with a deletion date', () => {
    const d = decideLifecycle(input({ sub: 'canceled', status: 'suspended', vmSuspended: true, endedAt: now }));
    expect(d).toEqual({ kind: 'suspend', reason: 'cancelled', terminateAfter: new Date(now.getTime() + 7 * day) });
  });

  it('cancels an order whose subscription ended before its VM was made', () => {
    expect(decideLifecycle(input({ sub: 'canceled', status: 'paid', vmId: null }))).toEqual({ kind: 'cancel' });
    expect(decideLifecycle(input({ sub: 'incomplete_expired', status: 'failed', vmId: null }))).toEqual({ kind: 'cancel' });
  });

  it.each(['checkout', 'expired', 'provisioning', 'terminated', 'cancelled'])('leaves %s orders alone', (status) => {
    expect(decideLifecycle(input({ status, sub: 'canceled' }))).toEqual({ kind: 'none' });
  });
});

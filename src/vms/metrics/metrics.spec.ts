import { aggregate, bucketize, counterReading, rates, toSample, type CounterReading, type Sample } from './metrics.js';

const reading = (at: number, over: Partial<CounterReading> = {}): CounterReading => ({
  at,
  uptime: at / 1000,
  netin: 0,
  netout: 0,
  diskread: 0,
  diskwrite: 0,
  ...over,
});

const sample = (over: Partial<Sample> = {}): Sample => ({
  cpu: 0.5,
  cpus: 2,
  memoryUsedMib: 1024,
  memoryTotalMib: 2048,
  netIn: 100,
  netOut: 50,
  diskRead: 0,
  diskWrite: 10,
  ...over,
});

describe('rates', () => {
  it('turns counter differences into bytes per second', () => {
    const prev = reading(60_000, { netin: 1000, netout: 0, diskread: 6000, diskwrite: 0 });
    const cur = reading(120_000, { netin: 7000, netout: 600, diskread: 6000, diskwrite: 60_000 });
    expect(rates(prev, cur)).toEqual({ netIn: 100, netOut: 10, diskRead: 0, diskWrite: 1000 });
  });

  it('has none without an earlier reading, after a restart, or across a long gap', () => {
    const none = { netIn: null, netOut: null, diskRead: null, diskWrite: null };
    expect(rates(undefined, reading(1000))).toEqual(none);
    // The VM restarted: uptime went down and the counters began again.
    expect(rates(reading(60_000, { uptime: 5000, netin: 9999 }), reading(120_000, { uptime: 30, netin: 10 }))).toEqual(none);
    expect(rates(reading(0), reading(11 * 60_000))).toEqual(none);
  });

  it('drops only a counter that went backwards', () => {
    const r = rates(reading(0, { netin: 500, diskread: 0 }), reading(10_000, { netin: 100, diskread: 1000 }));
    expect(r).toMatchObject({ netIn: null, diskRead: 100 });
  });
});

describe('toSample', () => {
  it('reads Proxmox stats into MiB and a 0–1 CPU share', () => {
    const stats = { vmid: 100, cpu: 1.4, cpus: 4, mem: 512 * 1024 ** 2, maxmem: 2048 * 1024 ** 2 };
    const s = toSample(stats, rates(undefined, counterReading(stats, 0)));
    expect(s).toEqual({ cpu: 1, cpus: 4, memoryUsedMib: 512, memoryTotalMib: 2048, netIn: null, netOut: null, diskRead: null, diskWrite: null });
  });
});

describe('aggregate', () => {
  it('averages and peaks, ignoring missing rates', () => {
    const a = aggregate([sample({ cpu: 0.2, netIn: null }), sample({ cpu: 0.6, netIn: 300, memoryUsedMib: 2000 })]);
    expect(a.cpuAvg).toBeCloseTo(0.4);
    expect(a).toMatchObject({ samples: 2, cpuMax: 0.6, netInAvg: 300, netInMax: 300, memoryUsedMibAvg: 1512, memoryUsedMibMax: 2000 });
    expect(aggregate([sample({ diskRead: null })])).toMatchObject({ diskReadAvg: null, diskReadMax: null });
  });
});

describe('bucketize', () => {
  it('fills every step of the range, with nulls where the VM was off', () => {
    const t0 = Date.UTC(2026, 11, 2, 10, 0, 0);
    const points = bucketize(
      [
        { at: new Date(t0 + 10_000), ...sample({ cpu: 0.2 }) },
        { at: new Date(t0 + 50_000), ...sample({ cpu: 0.4 }) },
        { at: new Date(t0 + 180_000), ...sample({ cpu: 1 }) },
      ],
      t0 + 5_000,
      t0 + 200_000,
      60_000,
    );
    expect(points.map((p) => p.t)).toEqual([0, 1, 2, 3].map((m) => new Date(t0 + m * 60_000).toISOString()));
    expect(points[0].cpu).toBeCloseTo(0.3);
    expect(points[1]).toMatchObject({ cpu: null, memoryUsedMib: null, netIn: null });
    expect(points[3].cpu).toBe(1);
  });
});

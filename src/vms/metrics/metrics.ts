/**
 * The arithmetic behind VM metrics, kept free of Nest and the database so it
 * can be tested on its own: per-second rates from Proxmox's cumulative
 * counters, hourly rollups, and the even time buckets the charts draw.
 */

/** What Proxmox reports for a running VM (`/nodes/{node}/qemu` and `…/status/current`). */
export interface ProxmoxVmStats {
  vmid: number | string;
  status?: string;
  template?: number;
  /** CPU in use, 0–1 of the VM's vCPUs. */
  cpu?: number;
  cpus?: number;
  /** Bytes. */
  mem?: number;
  maxmem?: number;
  uptime?: number;
  /** Cumulative bytes since the VM started. */
  netin?: number;
  netout?: number;
  diskread?: number;
  diskwrite?: number;
}

/** One reading of a VM's cumulative counters, to turn the next one into rates. */
export interface CounterReading {
  at: number; // ms
  uptime: number;
  netin: number;
  netout: number;
  diskread: number;
  diskwrite: number;
}

export interface Rates {
  netIn: number | null;
  netOut: number | null;
  diskRead: number | null;
  diskWrite: number | null;
}

const NO_RATES: Rates = { netIn: null, netOut: null, diskRead: null, diskWrite: null };

/** A reading further apart than this says nothing useful about the rate now. */
const MAX_RATE_GAP_MS = 10 * 60_000;

export function counterReading(stats: ProxmoxVmStats, at: number): CounterReading {
  return {
    at,
    uptime: num(stats.uptime),
    netin: num(stats.netin),
    netout: num(stats.netout),
    diskread: num(stats.diskread),
    diskwrite: num(stats.diskwrite),
  };
}

/**
 * Bytes per second between two readings. Null when there's no usable earlier
 * reading: none at all, too old, or the VM restarted in between (its counters
 * start again from zero, so the uptime went down or a counter did).
 */
export function rates(prev: CounterReading | undefined, cur: CounterReading): Rates {
  if (!prev) return NO_RATES;
  const ms = cur.at - prev.at;
  if (ms < 500 || ms > MAX_RATE_GAP_MS || cur.uptime < prev.uptime) return NO_RATES;
  const rate = (a: number, b: number) => (b >= a ? (b - a) / (ms / 1000) : null);
  return {
    netIn: rate(prev.netin, cur.netin),
    netOut: rate(prev.netout, cur.netout),
    diskRead: rate(prev.diskread, cur.diskread),
    diskWrite: rate(prev.diskwrite, cur.diskwrite),
  };
}

/** One minute's sample of a VM, as log_vm_metrics stores it. */
export interface Sample extends Rates {
  cpu: number;
  cpus: number;
  memoryUsedMib: number;
  memoryTotalMib: number;
}

export function toSample(stats: ProxmoxVmStats, r: Rates): Sample {
  return {
    cpu: clamp01(num(stats.cpu)),
    cpus: Math.max(1, Math.round(num(stats.cpus) || 1)),
    memoryUsedMib: Math.round(num(stats.mem) / 1024 ** 2),
    memoryTotalMib: Math.round(num(stats.maxmem) / 1024 ** 2),
    ...r,
  };
}

/** An hour of one VM's samples, as log_vm_metrics_hourly stores it. */
export interface HourlyAggregate {
  samples: number;
  cpuAvg: number;
  cpuMax: number;
  memoryUsedMibAvg: number;
  memoryUsedMibMax: number;
  memoryTotalMib: number;
  netInAvg: number | null;
  netInMax: number | null;
  netOutAvg: number | null;
  netOutMax: number | null;
  diskReadAvg: number | null;
  diskReadMax: number | null;
  diskWriteAvg: number | null;
  diskWriteMax: number | null;
}

/** Averages and peaks of some samples (at least one). Rates ignore the samples that have none. */
export function aggregate(samples: Sample[]): HourlyAggregate {
  const avgMax = (values: (number | null)[]): [number | null, number | null] => {
    const known = values.filter((v): v is number => v !== null);
    if (!known.length) return [null, null];
    return [known.reduce((a, b) => a + b, 0) / known.length, Math.max(...known)];
  };
  const [cpuAvg, cpuMax] = avgMax(samples.map((s) => s.cpu));
  const [memAvg, memMax] = avgMax(samples.map((s) => s.memoryUsedMib));
  const [netInAvg, netInMax] = avgMax(samples.map((s) => s.netIn));
  const [netOutAvg, netOutMax] = avgMax(samples.map((s) => s.netOut));
  const [diskReadAvg, diskReadMax] = avgMax(samples.map((s) => s.diskRead));
  const [diskWriteAvg, diskWriteMax] = avgMax(samples.map((s) => s.diskWrite));
  return {
    samples: samples.length,
    cpuAvg: cpuAvg!,
    cpuMax: cpuMax!,
    memoryUsedMibAvg: memAvg!,
    memoryUsedMibMax: memMax!,
    memoryTotalMib: Math.max(...samples.map((s) => s.memoryTotalMib)),
    netInAvg,
    netInMax,
    netOutAvg,
    netOutMax,
    diskReadAvg,
    diskReadMax,
    diskWriteAvg,
    diskWriteMax,
  };
}

/** One point of a chart: the bucket starting at `t`. Every value is null where the VM wasn't running. */
export interface MetricPoint {
  t: string;
  /** 0–1 of the VM's vCPUs. */
  cpu: number | null;
  memoryUsedMib: number | null;
  memoryTotalMib: number | null;
  /** Bytes per second. */
  netIn: number | null;
  netOut: number | null;
  diskRead: number | null;
  diskWrite: number | null;
}

export const RANGES = {
  '1h': { ms: 3600_000, stepMs: 60_000, source: 'raw' },
  '24h': { ms: 24 * 3600_000, stepMs: 5 * 60_000, source: 'raw' },
  '7d': { ms: 7 * 24 * 3600_000, stepMs: 3600_000, source: 'hourly' },
  '30d': { ms: 30 * 24 * 3600_000, stepMs: 3600_000, source: 'hourly' },
} as const;
export type MetricRange = keyof typeof RANGES;

/** A sample or an hourly aggregate, placed in time, for bucketing. */
export interface TimedSample extends Sample {
  at: Date;
}

/**
 * Every bucket from `since` to `until` (`stepMs` wide, aligned to the step),
 * each the average of the samples in it, or nulls where there are none so
 * the chart's line breaks where the VM was off.
 */
export function bucketize(samples: TimedSample[], since: number, until: number, stepMs: number): MetricPoint[] {
  const first = Math.floor(since / stepMs) * stepMs;
  const groups = new Map<number, TimedSample[]>();
  for (const s of samples) {
    const key = Math.floor(s.at.getTime() / stepMs) * stepMs;
    if (key < first || key > until) continue;
    let group = groups.get(key);
    if (!group) groups.set(key, (group = []));
    group.push(s);
  }
  const points: MetricPoint[] = [];
  for (let t = first; t <= until; t += stepMs) {
    const group = groups.get(t);
    if (!group) {
      points.push({ t: new Date(t).toISOString(), cpu: null, memoryUsedMib: null, memoryTotalMib: null, netIn: null, netOut: null, diskRead: null, diskWrite: null });
      continue;
    }
    const a = aggregate(group);
    points.push({
      t: new Date(t).toISOString(),
      cpu: a.cpuAvg,
      memoryUsedMib: Math.round(a.memoryUsedMibAvg),
      memoryTotalMib: a.memoryTotalMib,
      netIn: a.netInAvg,
      netOut: a.netOutAvg,
      diskRead: a.diskReadAvg,
      diskWrite: a.diskWriteAvg,
    });
  }
  return points;
}

/** The start of the hour `ms` is in. */
export const hourStart = (ms: number) => Math.floor(ms / 3600_000) * 3600_000;

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

import {
  BadGatewayException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { And, LessThan, MoreThanOrEqual, type Repository } from 'typeorm';
import type { Env } from '../../config/env.js';
import { mapLimit } from '../../common/map-limit.js';
import { Host } from '../../hosts/host.entity.js';
import { HostsService } from '../../hosts/hosts.service.js';
import { ProbeError, ProxmoxClient } from '../../hosts/proxmox-client.js';
import { Vm } from '../vm.entity.js';
import { LogVmMetricHourly } from './log-vm-metric-hourly.entity.js';
import { LogVmMetric } from './log-vm-metric.entity.js';
import {
  aggregate,
  bucketize,
  counterReading,
  hourStart,
  RANGES,
  rates,
  toSample,
  type CounterReading,
  type MetricPoint,
  type MetricRange,
  type ProxmoxVmStats,
  type TimedSample,
} from './metrics.js';

/** A chart's worth of one VM's metrics. The same shape in both areas: it holds nothing about the host. */
export interface MetricHistory {
  range: MetricRange;
  /** Width of each point's bucket. */
  stepSeconds: number;
  /** How often the background worker samples (0: it's off). */
  intervalSeconds: number;
  points: MetricPoint[];
}

/** The VM right now, read from Proxmox (cached for a few seconds). Usage is null when it isn't running. */
export interface LiveMetrics extends Omit<MetricPoint, 't'> {
  at: string;
  status: string;
  uptime: number;
  cpus: number | null;
}

export interface SampleResult {
  hostId: string;
  hostName: string;
  ok: boolean;
  /** Running VMs sampled. */
  sampled: number;
  error: string | null;
}

/** Hosts sampled at once. */
const CONCURRENCY = 4;
/** Live reads of one VM within this share one call to Proxmox, however many people are watching. */
const LIVE_TTL_MS = 3_000;
/** Live readings older than this are forgotten. */
const LIVE_KEEP_MS = 10 * 60_000;
const INSERT_CHUNK = 200;

/**
 * VM resource use (CPU, memory, disk and network I/O), for both areas.
 *
 * The background worker (VmMetricsWorker) calls sampleAll() every
 * VM_METRICS_INTERVAL_SECONDS: one request per host lists every VM's usage,
 * and each running VM gets a log_vm_metrics row. Once an hour is over,
 * rollup() averages it into log_vm_metrics_hourly and prunes both tables.
 * Charts read history(); a page that's open polls live(), which goes to
 * Proxmox directly and is never stored.
 *
 * Disk and network rates come from Proxmox's cumulative byte counters: the
 * difference from the previous reading, kept in memory, so the first sample
 * after a restart (of virtman or the VM) has none.
 */
@Injectable()
export class VmMetricsService {
  private readonly logger = new Logger(VmMetricsService.name);
  /** Each VM's counters at the worker's last sample. */
  private readonly sampled = new Map<string, CounterReading>();
  /** Each VM's last live read, and the answer it gave. */
  private readonly liveReads = new Map<string, { reading: CounterReading; value: LiveMetrics }>();
  private readonly liveInFlight = new Map<string, Promise<LiveMetrics>>();
  /** The hour rollup() last ran up to, so it does its work once an hour. */
  private rolledUpTo = 0;

  constructor(
    @InjectRepository(LogVmMetric) private readonly raw: Repository<LogVmMetric>,
    @InjectRepository(LogVmMetricHourly) private readonly hourly: Repository<LogVmMetricHourly>,
    @InjectRepository(Vm) private readonly vms: Repository<Vm>,
    @InjectRepository(Host) private readonly hostRows: Repository<Host>,
    private readonly hosts: HostsService,
    private readonly proxmox: ProxmoxClient,
    private readonly config: ConfigService<Env, true>,
  ) {}

  // ------------------------------------------------------------------ reading

  /** Any VM's history (the admin area). */
  async history(id: string, range: MetricRange): Promise<MetricHistory> {
    return this.series((await this.requireVm(id)).id, range);
  }

  /** One of `userId`'s VMs (the client area). Anyone else's is a 404. */
  async historyOwned(userId: string, id: string, range: MetricRange): Promise<MetricHistory> {
    return this.series((await this.requireVm(id, userId)).id, range);
  }

  async live(id: string): Promise<LiveMetrics> {
    return this.liveOf(await this.requireVm(id), false);
  }

  async liveOwned(userId: string, id: string): Promise<LiveMetrics> {
    return this.liveOf(await this.requireVm(id, userId), true);
  }

  private async requireVm(id: string, ownerId?: string): Promise<Vm> {
    const vm = await this.vms.findOneBy(ownerId ? { id, ownerId } : { id });
    if (!vm) throw new NotFoundException('VM not found');
    return vm;
  }

  private async series(vmId: string, range: MetricRange): Promise<MetricHistory> {
    const spec = RANGES[range];
    const intervalSeconds = this.config.get('VM_METRICS_INTERVAL_SECONDS', { infer: true });
    // Buckets narrower than the sampling interval would be mostly empty.
    const stepMs = Math.max(spec.stepMs, intervalSeconds * 1000);
    const until = Date.now();
    const since = until - spec.ms;
    const samples: TimedSample[] = [];

    if (spec.source === 'raw') {
      samples.push(...(await this.raw.find({ where: { vmId, at: MoreThanOrEqual(new Date(since)) }, order: { at: 'ASC' } })));
    } else {
      const hours = await this.hourly.find({ where: { vmId, hour: MoreThanOrEqual(new Date(hourStart(since))) }, order: { hour: 'ASC' } });
      for (const h of hours) {
        samples.push({
          at: h.hour,
          cpu: h.cpuAvg,
          cpus: h.cpus,
          memoryUsedMib: h.memoryUsedMibAvg,
          memoryTotalMib: h.memoryTotalMib,
          netIn: h.netInAvg,
          netOut: h.netOutAvg,
          diskRead: h.diskReadAvg,
          diskWrite: h.diskWriteAvg,
        });
      }
      // The hours not rolled up yet (this one, at least) come from the raw samples.
      const rawSince = hours.length ? hours[hours.length - 1].hour.getTime() + 3600_000 : hourStart(since);
      samples.push(...(await this.raw.find({ where: { vmId, at: MoreThanOrEqual(new Date(rawSince)) }, order: { at: 'ASC' } })));
    }

    return { range, stepSeconds: stepMs / 1000, intervalSeconds, points: bucketize(samples, since, until, stepMs) };
  }

  private liveOf(vm: Vm, owned: boolean): Promise<LiveMetrics> {
    const cached = this.liveReads.get(vm.id);
    if (cached && Date.now() - cached.reading.at < LIVE_TTL_MS) return Promise.resolve(cached.value);
    const inFlight = this.liveInFlight.get(vm.id);
    if (inFlight) return inFlight;
    const read = this.readLive(vm, owned).finally(() => this.liveInFlight.delete(vm.id));
    this.liveInFlight.set(vm.id, read);
    return read;
  }

  private async readLive(vm: Vm, owned: boolean): Promise<LiveMetrics> {
    let stats: ProxmoxVmStats;
    try {
      const host = await this.hosts.get(vm.hostId);
      if (!host.enabled) {
        throw new ServiceUnavailableException(owned ? "Live data isn't available right now" : `${host.name} is disabled`);
      }
      const conn = await this.hosts.connection(vm.hostId);
      stats = await this.proxmox.get<ProxmoxVmStats>(conn.target, `/nodes/${encodeURIComponent(conn.node)}/qemu/${vm.vmid}/status/current`);
    } catch (error) {
      // Owners aren't told about virtman's hosts.
      if (owned) {
        if (error instanceof ProbeError || error instanceof HttpException) {
          throw new ServiceUnavailableException("Live data isn't available right now");
        }
        throw error;
      }
      if (error instanceof ProbeError) throw new BadGatewayException({ message: `Couldn't read the VM from Proxmox: ${error.message}`, code: error.code });
      throw error;
    }

    const now = Date.now();
    this.forgetOldLiveReads(now);
    const reading = counterReading(stats, now);
    const running = stats.status === 'running';
    let value: LiveMetrics;
    if (running) {
      // Rates from the last live read, or else the worker's last sample.
      const sample = toSample(stats, rates(this.liveReads.get(vm.id)?.reading ?? this.sampled.get(vm.id), reading));
      value = { at: new Date(now).toISOString(), status: stats.status ?? 'unknown', uptime: reading.uptime, ...sample };
    } else {
      value = {
        at: new Date(now).toISOString(),
        status: stats.status ?? 'unknown',
        uptime: 0,
        cpu: null,
        cpus: null,
        memoryUsedMib: null,
        memoryTotalMib: null,
        netIn: null,
        netOut: null,
        diskRead: null,
        diskWrite: null,
      };
    }
    this.liveReads.set(vm.id, { reading, value });
    return value;
  }

  private forgetOldLiveReads(now: number) {
    for (const [id, r] of this.liveReads) if (now - r.reading.at > LIVE_KEEP_MS) this.liveReads.delete(id);
  }

  // ------------------------------------------------------------------ sampling (the worker)

  /** Samples every running VM on every enabled host. A host that fails doesn't stop the others. */
  async sampleAll(): Promise<SampleResult[]> {
    const hosts = await this.hostRows.find({ where: { enabled: true }, order: { name: 'ASC' } });
    const seen = new Set<string>();
    const results = await mapLimit(hosts, CONCURRENCY, (h) => this.sampleHost(h, seen));
    // VMs that stopped or went away: their next sample starts afresh.
    for (const id of this.sampled.keys()) if (!seen.has(id)) this.sampled.delete(id);
    return results;
  }

  private async sampleHost(host: Host, seen: Set<string>): Promise<SampleResult> {
    const result: SampleResult = { hostId: host.id, hostName: host.name, ok: true, sampled: 0, error: null };
    try {
      const conn = await this.hosts.connection(host.id);
      const listed = await this.proxmox.get<ProxmoxVmStats[]>(conn.target, `/nodes/${encodeURIComponent(conn.node)}/qemu`);
      const at = new Date();
      const ids = new Map((await this.vms.find({ where: { hostId: host.id }, select: { id: true, vmid: true } })).map((v) => [v.vmid, v.id]));
      const rows: LogVmMetric[] = [];
      for (const l of listed) {
        const vmid = Number(l.vmid);
        const vmId = ids.get(vmid);
        // VMs the mirror doesn't have yet are picked up after the next sync.
        if (!vmId || l.status !== 'running' || l.template) continue;
        const reading = counterReading(l, at.getTime());
        const sample = toSample(l, rates(this.sampled.get(vmId), reading));
        this.sampled.set(vmId, reading);
        seen.add(vmId);
        rows.push({ vmId, at, hostId: host.id, vmid, ...sample });
      }
      for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
        await this.raw.createQueryBuilder().insert().values(rows.slice(i, i + INSERT_CHUNK)).orIgnore().execute();
      }
      result.sampled = rows.length;
    } catch (error) {
      result.ok = false;
      result.error = error instanceof Error ? error.message : String(error);
    }
    return result;
  }

  /**
   * Once per hour: rolls every finished hour of samples up into
   * log_vm_metrics_hourly, then deletes samples and rollups past their
   * retention. Safe to run again: an hour already rolled up is left alone.
   * Returns how many hourly rows it wrote.
   */
  async rollup(now = Date.now()): Promise<number> {
    const end = hourStart(now);
    if (end <= this.rolledUpTo) return 0;

    const [latest] = await this.hourly.find({ order: { hour: 'DESC' }, take: 1 });
    const [oldest] = await this.raw.find({ order: { at: 'ASC' }, take: 1 });
    let written = 0;
    if (oldest) {
      const start = Math.max(latest ? latest.hour.getTime() + 3600_000 : 0, hourStart(oldest.at.getTime()));
      for (let h = start; h < end; h += 3600_000) {
        written += await this.rollupHour(h);
      }
    }
    await this.prune(now);
    this.rolledUpTo = end;
    return written;
  }

  private async rollupHour(hour: number): Promise<number> {
    const rows = await this.raw.find({ where: { at: And(MoreThanOrEqual(new Date(hour)), LessThan(new Date(hour + 3600_000))) } });
    const byVm = new Map<string, LogVmMetric[]>();
    for (const r of rows) {
      let list = byVm.get(r.vmId);
      if (!list) byVm.set(r.vmId, (list = []));
      list.push(r);
    }
    const rollups: LogVmMetricHourly[] = [...byVm.values()].map((samples) => {
      const a = aggregate(samples);
      const last = samples[samples.length - 1];
      return {
        vmId: last.vmId,
        hour: new Date(hour),
        hostId: last.hostId,
        vmid: last.vmid,
        cpus: Math.max(...samples.map((s) => s.cpus)),
        ...a,
      };
    });
    for (let i = 0; i < rollups.length; i += INSERT_CHUNK) {
      await this.hourly.createQueryBuilder().insert().values(rollups.slice(i, i + INSERT_CHUNK)).orIgnore().execute();
    }
    return rollups.length;
  }

  private async prune(now: number) {
    const rawHours = this.config.get('VM_METRICS_RAW_HOURS', { infer: true });
    const hourlyDays = this.config.get('VM_METRICS_HOURLY_DAYS', { infer: true });
    try {
      await this.raw.delete({ at: LessThan(new Date(now - rawHours * 3600_000)) });
      await this.hourly.delete({ hour: LessThan(new Date(now - hourlyDays * 24 * 3600_000)) });
    } catch (error) {
      this.logger.error('Could not prune old VM metrics', error as Error);
    }
  }
}

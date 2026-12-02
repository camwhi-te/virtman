import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import type { Env } from '../../config/env.js';
import { VmMetricsService } from './vm-metrics.service.js';

const INTERVAL_NAME = 'vm-metrics';
/** The first sample is taken shortly after start-up, after the first VM sync has had a head start. */
const FIRST_RUN_DELAY_MS = 20_000;

/**
 * Samples every running VM's CPU, memory, disk and network use every
 * VM_METRICS_INTERVAL_SECONDS, whether or not anyone is looking, and rolls
 * finished hours up. In-process, like VmSyncWorker: runs never overlap (one
 * still going when the next is due makes that one skip). 0 turns it off.
 */
@Injectable()
export class VmMetricsWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(VmMetricsWorker.name);
  private running: Promise<void> | null = null;
  private firstRun: NodeJS.Timeout | null = null;
  /** Hosts whose last sample failed, so a failure is logged once, not every minute. */
  private readonly failing = new Set<string>();

  constructor(
    private readonly metrics: VmMetricsService,
    private readonly scheduler: SchedulerRegistry,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onApplicationBootstrap() {
    const seconds = this.config.get('VM_METRICS_INTERVAL_SECONDS', { infer: true });
    if (!seconds) {
      this.logger.log('Background VM metrics are off (VM_METRICS_INTERVAL_SECONDS=0)');
      return;
    }
    this.scheduler.addInterval(INTERVAL_NAME, setInterval(() => void this.run(), seconds * 1000));
    this.firstRun = setTimeout(() => void this.run(), Math.min(FIRST_RUN_DELAY_MS, seconds * 1000));
    this.logger.log(`Background VM metrics every ${seconds} seconds`);
  }

  async onApplicationShutdown() {
    if (this.firstRun) clearTimeout(this.firstRun);
    if (this.scheduler.doesExist('interval', INTERVAL_NAME)) this.scheduler.deleteInterval(INTERVAL_NAME);
    await this.running;
  }

  /** One sample of every enabled host, then the hourly rollup when an hour has ended. */
  run(): Promise<void> {
    if (this.running) return this.running;
    this.running = (async () => {
      for (const r of await this.metrics.sampleAll()) {
        if (!r.ok && !this.failing.has(r.hostId)) {
          this.failing.add(r.hostId);
          this.logger.warn(`VM metrics: sampling ${r.hostName} failed: ${r.error}`);
        } else if (r.ok && this.failing.delete(r.hostId)) {
          this.logger.log(`VM metrics: sampling ${r.hostName} works again`);
        }
      }
      const rolled = await this.metrics.rollup();
      if (rolled) this.logger.log(`VM metrics: rolled up ${rolled} VM-hour(s)`);
    })()
      .catch((error: unknown) => this.logger.error('VM metrics run failed', error as Error))
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }
}

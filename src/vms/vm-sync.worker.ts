import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import type { Env } from '../config/env.js';
import { SYNC_SOURCE } from './vm-log.service.js';
import { VmsService } from './vms.service.js';

const INTERVAL_NAME = 'vm-sync';
/** The first sync runs shortly after start-up, not during it. */
const FIRST_RUN_DELAY_MS = 15_000;

/**
 * Re-reads every enabled host's VMs every VMS_SYNC_INTERVAL_MINUTES, so the
 * mirror catches up with changes made outside virtman (in the Proxmox UI, by
 * the guest itself, …). Runs never overlap: a run still going when the next
 * is due makes that one skip. 0 turns it off.
 */
@Injectable()
export class VmSyncWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(VmSyncWorker.name);
  private running: Promise<void> | null = null;
  private firstRun: NodeJS.Timeout | null = null;

  constructor(
    private readonly vms: VmsService,
    private readonly scheduler: SchedulerRegistry,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onApplicationBootstrap() {
    const minutes = this.config.get('VMS_SYNC_INTERVAL_MINUTES', { infer: true });
    if (!minutes) {
      this.logger.log('Background VM sync is off (VMS_SYNC_INTERVAL_MINUTES=0)');
      return;
    }
    this.scheduler.addInterval(INTERVAL_NAME, setInterval(() => void this.run(), minutes * 60_000));
    this.firstRun = setTimeout(() => void this.run(), FIRST_RUN_DELAY_MS);
    this.logger.log(`Background VM sync every ${minutes} minute${minutes === 1 ? '' : 's'}`);
  }

  async onApplicationShutdown() {
    if (this.firstRun) clearTimeout(this.firstRun);
    if (this.scheduler.doesExist('interval', INTERVAL_NAME)) this.scheduler.deleteInterval(INTERVAL_NAME);
    await this.running;
  }

  /** One pass over every enabled host. Skipped if the last one is still going. */
  run(): Promise<void> {
    if (this.running) return this.running;
    this.running = this.vms
      .syncAll(SYNC_SOURCE)
      .then((results) => {
        const failed = results.filter((r) => !r.ok);
        const changes = results.reduce((n, r) => n + r.added + r.removed + r.changed, 0);
        if (failed.length || changes) {
          this.logger.log(
            `VM sync: ${results.length} host(s), ${changes} change(s)` +
              (failed.length ? `, failed: ${failed.map((r) => `${r.hostName} (${r.error})`).join(', ')}` : ''),
          );
        }
      })
      .catch((error: unknown) => this.logger.error('VM sync failed', error as Error))
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }
}

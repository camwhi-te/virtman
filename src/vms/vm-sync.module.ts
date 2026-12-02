import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { VmMetricsModule } from './metrics/vm-metrics.module.js';
import { VmMetricsWorker } from './metrics/vm-metrics.worker.js';
import { VmSyncWorker } from './vm-sync.worker.js';
import { VmsModule } from './vms.module.js';

/** The background VM workers (sync, metrics). Only the app imports it: the CLI shouldn't start timers. */
@Module({
  imports: [ScheduleModule.forRoot(), VmsModule, VmMetricsModule],
  providers: [VmSyncWorker, VmMetricsWorker],
})
export class VmSyncModule {}

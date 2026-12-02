import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { VmSyncWorker } from './vm-sync.worker.js';
import { VmsModule } from './vms.module.js';

/** The background VM sync. Only the app imports it: the CLI shouldn't start timers. */
@Module({
  imports: [ScheduleModule.forRoot(), VmsModule],
  providers: [VmSyncWorker],
})
export class VmSyncModule {}

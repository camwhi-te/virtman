import { Module } from '@nestjs/common';
import { VmMetricsModule } from '../metrics/vm-metrics.module.js';
import { VmsModule } from '../vms.module.js';
import { OwnedVmsController } from './owned-vms.controller.js';

/** /api/vms: each user's own VMs, for the client area. Same VmsService as the admin API. */
@Module({
  imports: [VmsModule, VmMetricsModule],
  controllers: [OwnedVmsController],
})
export class OwnedVmsModule {}

import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Host } from '../../hosts/host.entity.js';
import { HostsModule } from '../../hosts/hosts.module.js';
import { Vm } from '../vm.entity.js';
import { LogVmMetricHourly } from './log-vm-metric-hourly.entity.js';
import { LogVmMetric } from './log-vm-metric.entity.js';
import { VmMetricsService } from './vm-metrics.service.js';

/** VM resource use: samples, rollups, history and live reads. No timers: VmMetricsWorker is in VmSyncModule. */
@Module({
  imports: [HostsModule, TypeOrmModule.forFeature([LogVmMetric, LogVmMetricHourly, Vm, Host])],
  providers: [VmMetricsService],
  exports: [VmMetricsService],
})
export class VmMetricsModule {}

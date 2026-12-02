import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Host } from '../hosts/host.entity.js';
import { HostsModule } from '../hosts/hosts.module.js';
import { LogVm } from './log-vm.entity.js';
import { VmLogService } from './vm-log.service.js';
import { VmSync } from './vm-sync.entity.js';
import { Vm } from './vm.entity.js';
import { VmsService } from './vms.service.js';
import { User } from '../users/user.entity.js';

/** QEMU VMs on the hosts: virtman's mirror of them, changes, and history. No timers: see VmSyncModule. */
@Module({
  imports: [HostsModule, TypeOrmModule.forFeature([Vm, VmSync, LogVm, Host, User])],
  providers: [VmsService, VmLogService],
  exports: [VmsService],
})
export class VmsModule {}

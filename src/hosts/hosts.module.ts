import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HostLogService } from './host-log.service.js';
import { HostTag } from './host-tag.entity.js';
import { Host } from './host.entity.js';
import { HostsService } from './hosts.service.js';
import { LogHost } from './log-host.entity.js';
import { ProxmoxClient } from './proxmox-client.js';
import { SecretBox } from './secret-box.js';

/** Proxmox hosts and their history, shared by the admin API and the CLI. */
@Module({
  imports: [TypeOrmModule.forFeature([Host, HostTag, LogHost])],
  providers: [HostsService, HostLogService, SecretBox, ProxmoxClient],
  exports: [HostsService, HostLogService],
})
export class HostsModule {}

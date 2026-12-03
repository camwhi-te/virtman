import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HostLogService } from './host-log.service.js';
import { HostTag } from './host-tag.entity.js';
import { Host } from './host.entity.js';
import { HostsService } from './hosts.service.js';
import { LogHost } from './log-host.entity.js';
import { HostIpPool } from './network/host-ip-pool.entity.js';
import { HostIp } from './network/host-ip.entity.js';
import { HostNetwork } from './network/host-network.entity.js';
import { HostNetworkService } from './network/host-network.service.js';
import { IpPoolsService } from './network/ip-pools.service.js';
import { ProxmoxClient } from './proxmox-client.js';
import { SecretBox } from './secret-box.js';

/** Proxmox hosts, their networks (read-only) and history, shared by the admin API and the CLI. */
@Module({
  imports: [TypeOrmModule.forFeature([Host, HostTag, LogHost, HostNetwork, HostIp, HostIpPool])],
  providers: [HostsService, HostLogService, HostNetworkService, IpPoolsService, SecretBox, ProxmoxClient],
  exports: [HostsService, HostLogService, HostNetworkService, IpPoolsService, SecretBox, ProxmoxClient],
})
export class HostsModule {}

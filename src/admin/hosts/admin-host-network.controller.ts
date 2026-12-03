import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { hostIdSchema } from '../../hosts/hosts.schemas.js';
import { HostNetworkService } from '../../hosts/network/host-network.service.js';
import { IpPoolsService } from '../../hosts/network/ip-pools.service.js';
import { ipPoolSchema, type IpPoolInput } from '../../billing/billing.schemas.js';
import { z } from 'zod';
import {
  ipListQuerySchema,
  ipv4Schema,
  updateIpSchema,
  type IpListQuery,
  type UpdateIp,
} from '../../hosts/network/network.schemas.js';
import type { PublicUser } from '../../users/user.entity.js';
import { AdminPolicy } from '../admin.policy.js';

const idParam = { schema: hostIdSchema };

/**
 * A host's network, read from Proxmox: never changed by virtman. Only the
 * notes on addresses (reserved, a note) are virtman's own, and those are logged.
 */
@Can(AdminPolicy, 'administer')
@Controller('admin/hosts/:id')
export class AdminHostNetworkController {
  constructor(
    private readonly network: HostNetworkService,
    private readonly pools: IpPoolsService,
  ) {}

  /** The last scan with usage per subnet; `network: null` if never scanned. */
  @Get('network')
  async get(@Param('id', idParam) id: string) {
    return { network: await this.network.get(id) };
  }

  /** Reads the node's interfaces, guests and their addresses from Proxmox now. 502 if it can't. */
  @Post('network/scan')
  @HttpCode(200)
  async scan(@Param('id', idParam) id: string) {
    return { network: await this.network.scan(id) };
  }

  /** `?subnet=203.0.113.0/27&status=free|used|reserved|conflict|noted&search&page&pageSize&order` */
  @Get('ips')
  ips(@Param('id', idParam) id: string, @Query({ schema: ipListQuerySchema }) query: IpListQuery) {
    return this.network.listIps(id, query);
  }

  /** Reserve or release an address, or set its note (blank removes it). */
  @Patch('ips/:address')
  async updateIp(
    @Param('id', idParam) id: string,
    @Param('address', { schema: ipv4Schema }) address: string,
    @Body({ schema: updateIpSchema }) body: UpdateIp,
    @CurrentUser() user: PublicUser,
  ) {
    return {
      ip: await this.network.updateIp(id, address, body, { actor: { id: user.id, email: user.email }, via: 'admin' }),
    };
  }

  /** The subnets the store hands addresses out from, with how many are free by the last scan. */
  @Get('ip-pools')
  async listPools(@Param('id', idParam) id: string) {
    return { pools: await this.pools.list(id) };
  }

  /** Adds a pool, or changes the one with this CIDR: `{ cidr, bridge, vlan, gateway, enabled }`. */
  @Put('ip-pools')
  async putPool(@Param('id', idParam) id: string, @Body({ schema: ipPoolSchema }) body: IpPoolInput, @CurrentUser() user: PublicUser) {
    return { pool: await this.pools.put(id, body, { actor: { id: user.id, email: user.email }, via: 'admin' }) };
  }

  /** `?cidr=203.0.113.0/28`. Addresses already handed out stay with their VMs. */
  @Delete('ip-pools')
  @HttpCode(204)
  async removePool(@Param('id', idParam) id: string, @Query({ schema: z.object({ cidr: z.string().trim().min(1).max(18) }) }) query: { cidr: string }, @CurrentUser() user: PublicUser) {
    await this.pools.remove(id, query.cidr, { actor: { id: user.id, email: user.email }, via: 'admin' });
  }
}

import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ConfigService } from '@nestjs/config';
import { logListQuerySchema, type LogListQuery } from '../../common/log-list-query.js';
import type { Env } from '../../config/env.js';
import { hostIdSchema } from '../../hosts/hosts.schemas.js';
import type { PublicUser } from '../../users/user.entity.js';
import { VmMetricsService } from '../../vms/metrics/vm-metrics.service.js';
import type { VmChangeSource } from '../../vms/vm-log.service.js';
import {
  assignOwnerSchema,
  createVmSchema,
  metricsQuerySchema,
  powerSchema,
  syncSchema,
  updateVmSchema,
  vmIdSchema,
  vmListQuerySchema,
  type AssignOwner,
  type CreateVm,
  type MetricsQuery,
  type PowerAction,
  type UpdateVm,
  type VmListQuery,
} from '../../vms/vms.schemas.js';
import { VmsService } from '../../vms/vms.service.js';
import { AdminPolicy } from '../admin.policy.js';

const idParam = { schema: vmIdSchema };

/**
 * QEMU VMs on the hosts. Lists read virtman's mirror (`vms`); changes go to
 * Proxmox first and the mirror is refreshed from it. Proxmox refusing
 * something is a 422 with its message, a taken VMID a 409, an unreachable
 * node a 502.
 */
@Can(AdminPolicy, 'administer')
@Controller('admin')
export class AdminVmsController {
  constructor(
    private readonly vms: VmsService,
    private readonly metrics: VmMetricsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** `?page&pageSize&sort=name|vmid|status|memoryMib|host|owner|updatedAt&order&search&hostId&ownerId=<uuid>|none&status=running|stopped|other` */
  @Get('vms')
  list(@Query({ schema: vmListQuerySchema }) query: VmListQuery) {
    return this.vms.list(query);
  }

  /** Each host's last sync, and how often the background worker runs (0 = off). */
  @Get('vms/sync')
  async syncStatus(@Query({ schema: syncSchema }) query: { hostId?: string }) {
    return {
      intervalMinutes: this.config.get('VMS_SYNC_INTERVAL_MINUTES', { infer: true }),
      hosts: await this.vms.syncStatus(query.hostId),
    };
  }

  /** "Sync now": one host (`{ hostId }`), or every enabled host. Failures are in the results, not errors. */
  @Post('vms/sync')
  @HttpCode(200)
  async sync(@Body({ schema: syncSchema }) body: { hostId?: string }, @CurrentUser() user: PublicUser) {
    const source: VmChangeSource = { actor: { id: user.id, email: user.email }, via: 'sync' };
    return { results: body.hostId ? [await this.vms.syncHost(body.hostId, source)] : await this.vms.syncAll(source) };
  }

  @Post('vms')
  create(@Body({ schema: createVmSchema }) body: CreateVm, @CurrentUser() user: PublicUser) {
    return this.vms.create(body, actor(user));
  }

  @Get('vms/:id')
  async get(@Param('id', idParam) id: string) {
    return { vm: await this.vms.get(id) };
  }

  @Patch('vms/:id')
  update(@Param('id', idParam) id: string, @Body({ schema: updateVmSchema }) body: UpdateVm, @CurrentUser() user: PublicUser) {
    return this.vms.update(id, body, actor(user));
  }

  /** `{ ownerId: <user id> | null }`: whose client area lists the VM. Only virtman's record changes. */
  @Put('vms/:id/owner')
  async assignOwner(@Param('id', idParam) id: string, @Body({ schema: assignOwnerSchema }) body: AssignOwner, @CurrentUser() user: PublicUser) {
    return { vm: await this.vms.assignOwner(id, body.ownerId, actor(user)) };
  }

  /** `{ action: start|shutdown|stop|reboot }` */
  @Post('vms/:id/power')
  @HttpCode(200)
  power(
    @Param('id', idParam) id: string,
    @Body({ schema: powerSchema }) body: { action: PowerAction },
    @CurrentUser() user: PublicUser,
  ) {
    return this.vms.power(id, body.action, actor(user));
  }

  /** Destroys the VM and its disks on Proxmox. It must be stopped (409 otherwise). */
  @Delete('vms/:id')
  @HttpCode(204)
  async delete(@Param('id', idParam) id: string, @CurrentUser() user: PublicUser) {
    await this.vms.delete(id, actor(user));
  }

  /** log_vms for the VM: `?page&pageSize&sort=createdAt|event&order&event&search`. */
  @Get('vms/:id/audit-log')
  auditLog(@Param('id', idParam) id: string, @Query({ schema: logListQuerySchema }) query: LogListQuery) {
    return this.vms.history(id, query);
  }

  /** CPU, memory, disk and network use over `?range=1h|24h|7d|30d`, from the background samples. */
  @Get('vms/:id/metrics')
  metricsHistory(@Param('id', idParam) id: string, @Query({ schema: metricsQuerySchema }) query: MetricsQuery) {
    return this.metrics.history(id, query.range);
  }

  /** The VM's use right now, from Proxmox (cached a few seconds). For a page that's open to poll. */
  @Get('vms/:id/metrics/live')
  metricsLive(@Param('id', idParam) id: string) {
    return this.metrics.live(id);
  }

  /** What the create form offers on a host: next VMID, disk storages, ISOs, bridges. */
  @Get('hosts/:id/vm-options')
  async options(@Param('id', { schema: hostIdSchema }) id: string) {
    return { options: await this.vms.options(id) };
  }
}

function actor(user: PublicUser): VmChangeSource {
  return { actor: { id: user.id, email: user.email }, via: 'admin' };
}

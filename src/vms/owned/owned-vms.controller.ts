import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { PublicUser } from '../../users/user.entity.js';
import { VmMetricsService } from '../metrics/vm-metrics.service.js';
import type { VmChangeSource } from '../vm-log.service.js';
import {
  metricsQuerySchema,
  ownedVmListQuerySchema,
  powerSchema,
  vmIdSchema,
  type MetricsQuery,
  type OwnedVmListQuery,
  type PowerAction,
} from '../vms.schemas.js';
import { VmsService } from '../vms.service.js';

const idParam = { schema: vmIdSchema };

/**
 * The client area's VMs: every signed-in user, and only the VMs they own
 * (admins too: their own VMs here, everyone's under /api/admin/vms).
 * Someone else's VM is a 404, as if it didn't exist. Owners can see their
 * VMs, their resource use, and run power actions; changing or deleting a VM stays with admins.
 */
@Can.Anyone()
@Controller('vms')
export class OwnedVmsController {
  constructor(
    private readonly vms: VmsService,
    private readonly metrics: VmMetricsService,
  ) {}

  /** `?page&pageSize&sort=name|vmid|status|memoryMib|updatedAt&order&search&status=running|stopped|other` */
  @Get()
  list(@Query({ schema: ownedVmListQuerySchema }) query: OwnedVmListQuery, @CurrentUser() user: PublicUser) {
    return this.vms.listOwned(user.id, query);
  }

  @Get(':id')
  async get(@Param('id', idParam) id: string, @CurrentUser() user: PublicUser) {
    return { vm: await this.vms.getOwned(user.id, id) };
  }

  /** `{ action: start|shutdown|stop|reboot }` */
  @Post(':id/power')
  @HttpCode(200)
  power(@Param('id', idParam) id: string, @Body({ schema: powerSchema }) body: { action: PowerAction }, @CurrentUser() user: PublicUser) {
    const source: VmChangeSource = { actor: { id: user.id, email: user.email }, via: 'client' };
    return this.vms.powerOwned(user.id, id, body.action, source);
  }

  /** `?range=1h|24h|7d|30d`: the same history as the admin area's. */
  @Get(':id/metrics')
  metricsHistory(@Param('id', idParam) id: string, @Query({ schema: metricsQuerySchema }) query: MetricsQuery, @CurrentUser() user: PublicUser) {
    return this.metrics.historyOwned(user.id, id, query.range);
  }

  @Get(':id/metrics/live')
  metricsLive(@Param('id', idParam) id: string, @CurrentUser() user: PublicUser) {
    return this.metrics.liveOwned(user.id, id);
  }
}

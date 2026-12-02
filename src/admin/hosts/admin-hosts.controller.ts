import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Query, StreamableFile } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { logListQuerySchema, type LogListQuery } from '../../common/log-list-query.js';
import type { HostChangeSource } from '../../hosts/host-log.service.js';
import {
  certificateQuerySchema,
  createHostSchema,
  hostIdSchema,
  hostListQuerySchema,
  updateHostSchema,
  type CreateHost,
  type HostListQuery,
  type UpdateHost,
} from '../../hosts/hosts.schemas.js';
import { HostsService } from '../../hosts/hosts.service.js';
import type { PublicUser } from '../../users/user.entity.js';
import { AdminPolicy } from '../admin.policy.js';

const idParam = { schema: hostIdSchema };

/** scripts/pve-enroll.sh, from src/admin/hosts or dist/admin/hosts alike. */
const ENROL_SCRIPT = join(import.meta.dirname, '../../../scripts/pve-enroll.sh');

/**
 * Proxmox hosts. A create, or an edit to how a host is reached, is checked
 * against its API first: a failed check is a 422 whose body has `check`
 * (with the presented `fingerprint` on certificate errors); resend with
 * `force: true` to save anyway. The token secret is write-only.
 */
@Can(AdminPolicy, 'administer')
@Controller('admin/hosts')
export class AdminHostsController {
  constructor(private readonly hosts: HostsService) {}

  /** `?page&pageSize&sort=name|url|createdAt|updatedAt|lastCheckAt&order&search&tag&status=enabled|disabled&health=ok|failing|unchecked` */
  @Get()
  list(@Query({ schema: hostListQuerySchema }) query: HostListQuery) {
    return this.hosts.list(query);
  }

  /** Every tag in use, with how many hosts have it. */
  @Get('tags')
  async tags() {
    return { tags: await this.hosts.tags() };
  }

  /** The script to run on a node: it makes a token and prints the host's details as JSON to import. */
  @Get('enrol-script')
  @Header('content-type', 'text/x-shellscript; charset=utf-8')
  @Header('content-disposition', 'attachment; filename="pve-enroll.sh"')
  @Header('cache-control', 'no-store')
  async enrolScript() {
    return new StreamableFile(await readFile(ENROL_SCRIPT));
  }

  /** `?url=`: the certificate that address presents, to confirm before pinning it. */
  @Get('certificate')
  async certificate(@Query({ schema: certificateQuerySchema }) query: { url: string }) {
    return { certificate: await this.hosts.certificate(query.url) };
  }

  @Post()
  create(@Body({ schema: createHostSchema }) body: CreateHost, @CurrentUser() user: PublicUser) {
    return this.hosts.create(body, actor(user));
  }

  @Get(':id')
  async get(@Param('id', idParam) id: string) {
    return { host: await this.hosts.get(id) };
  }

  @Patch(':id')
  update(
    @Param('id', idParam) id: string,
    @Body({ schema: updateHostSchema }) body: UpdateHost,
    @CurrentUser() user: PublicUser,
  ) {
    return this.hosts.update(id, body, actor(user));
  }

  /** Removes virtman's record only: nothing is sent to the Proxmox node. */
  @Delete(':id')
  @HttpCode(204)
  async delete(@Param('id', idParam) id: string, @CurrentUser() user: PublicUser) {
    await this.hosts.delete(id, actor(user));
  }

  /** Checks the saved configuration now; the result is stored and logged. */
  @Post(':id/test')
  @HttpCode(200)
  test(@Param('id', idParam) id: string, @CurrentUser() user: PublicUser) {
    return this.hosts.test(id, actor(user));
  }

  /** log_hosts for the host: `?page&pageSize&sort=createdAt|event&order&event&search`. */
  @Get(':id/audit-log')
  auditLog(@Param('id', idParam) id: string, @Query({ schema: logListQuerySchema }) query: LogListQuery) {
    return this.hosts.auditHistory(id, query);
  }
}

function actor(user: PublicUser): HostChangeSource {
  return { actor: { id: user.id, email: user.email }, via: 'admin' };
}

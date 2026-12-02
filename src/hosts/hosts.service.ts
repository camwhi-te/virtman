import { randomUUID } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, type EntityManager, type Repository } from 'typeorm';
import { containsPattern, mapPage, paginate, type Page } from '../common/list-query.js';
import type { LogListQuery } from '../common/log-list-query.js';
import { isUniqueViolation } from '../database/errors.js';
import { diff } from '../users/user-log.service.js';
import { HostLogService, type HostChangeSource } from './host-log.service.js';
import { HostTag } from './host-tag.entity.js';
import { Host } from './host.entity.js';
import type { CreateHost, HostListQuery, UpdateHost } from './hosts.schemas.js';
import { ProbeError, ProxmoxClient, type CertificateInfo, type ProbeResult, type ProxmoxTarget } from './proxmox-client.js';
import { SecretBox, SecretUnreadableError } from './secret-box.js';

/** A host as the admin area and the CLI see it: never the token secret. */
export interface HostView {
  id: string;
  name: string;
  url: string;
  tokenId: string;
  fingerprint: string | null;
  enabled: boolean;
  notes: string | null;
  tags: string[];
  lastCheckAt: Date | null;
  lastCheckOk: boolean | null;
  lastCheckCode: string | null;
  lastCheckError: string | null;
  pveVersion: string | null;
  nodeName: string | null;
  clusterName: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** What a connection check found, as stored and logged. */
export type CheckResult = ProbeResult & { at: Date };

const SORT_COLUMNS = {
  name: 'host.name',
  url: 'host.url',
  createdAt: 'host.createdAt',
  updatedAt: 'host.updatedAt',
  lastCheckAt: 'host.lastCheckAt',
} as const;

/**
 * Proxmox hosts: the one implementation behind the admin API and the CLI.
 * Every change goes to log_hosts.
 *
 * - A new host, or a change to how it's reached, is checked against the API
 *   first and refused (422, with the check) if that fails, unless `force`.
 * - Token secrets are sealed with SecretBox and never leave this service.
 * - Deleting a host removes virtman's record and its tags only; nothing is
 *   sent to the Proxmox node.
 */
@Injectable()
export class HostsService {
  constructor(
    @InjectRepository(Host) private readonly hosts: Repository<Host>,
    @InjectRepository(HostTag) private readonly hostTags: Repository<HostTag>,
    private readonly dataSource: DataSource,
    private readonly log: HostLogService,
    private readonly secrets: SecretBox,
    private readonly proxmox: ProxmoxClient,
  ) {}

  async list(query: HostListQuery): Promise<Page<HostView>> {
    const qb = this.hosts.createQueryBuilder('host');
    if (query.search) {
      qb.andWhere(
        "(host.name LIKE :search ESCAPE '!' OR host.url LIKE :search ESCAPE '!' OR host.nodeName LIKE :search ESCAPE '!')",
        { search: containsPattern(query.search) },
      );
    }
    if (query.tag) {
      qb.andWhere('EXISTS (SELECT 1 FROM host_tags t WHERE t.host_id = host.id AND t.tag = :tag)', { tag: query.tag });
    }
    // Literals, not bound booleans: better-sqlite3 can't bind a boolean.
    if (query.status === 'enabled') qb.andWhere('host.enabled = 1');
    if (query.status === 'disabled') qb.andWhere('host.enabled = 0');
    if (query.health === 'ok') qb.andWhere('host.lastCheckOk = 1');
    if (query.health === 'failing') qb.andWhere('host.lastCheckOk = 0');
    if (query.health === 'unchecked') qb.andWhere('host.lastCheckAt IS NULL');

    const page = await paginate(qb, query, SORT_COLUMNS, 'host.id');
    const tags = await this.tagsOf(page.items.map((h) => h.id));
    return mapPage(page, (host) => toView(host, tags.get(host.id) ?? []));
  }

  async get(id: string): Promise<HostView> {
    const host = await this.hosts.findOneBy({ id });
    if (!host) throw new NotFoundException('Host not found');
    return toView(host, (await this.tagsOf([id])).get(id) ?? []);
  }

  /** By id or by name: what a person types at the CLI. */
  async find(idOrName: string): Promise<HostView> {
    const byName = await this.hosts.findOneBy({ name: idOrName });
    if (byName) return this.get(byName.id);
    if (!/^[0-9a-f-]{36}$/i.test(idOrName)) throw new NotFoundException(`No host named "${idOrName}"`);
    return this.get(idOrName);
  }

  /** Every tag in use, and how many hosts have it. */
  async tags(): Promise<{ tag: string; hosts: number }[]> {
    const rows = await this.hostTags
      .createQueryBuilder('t')
      .select('t.tag', 'tag')
      .addSelect('COUNT(*)', 'hosts')
      .groupBy('t.tag')
      .orderBy('t.tag', 'ASC')
      .getRawMany<{ tag: string; hosts: number | string }>();
    return rows.map((r) => ({ tag: r.tag, hosts: Number(r.hosts) }));
  }

  /** The certificate an address presents, for pinning. Nothing is sent to it. */
  async certificate(url: string): Promise<CertificateInfo> {
    try {
      return await this.proxmox.certificate(url);
    } catch (error) {
      if (error instanceof ProbeError) {
        throw new UnprocessableEntityException({ message: error.message, code: error.code });
      }
      throw error;
    }
  }

  async create(body: CreateHost, source: HostChangeSource): Promise<{ host: HostView; check: CheckResult }> {
    const check = await this.check(body);
    if (!check.ok && !body.force) throw checkFailed(check);

    const id = randomUUID();
    const now = new Date();
    const host = this.hosts.create({
      id,
      name: body.name,
      url: body.url,
      tokenId: body.tokenId,
      tokenSecret: this.secrets.seal(body.tokenSecret, id),
      fingerprint: body.fingerprint,
      enabled: body.enabled,
      notes: body.notes,
      lastCheckCode: null,
      lastCheckError: null,
      pveVersion: null,
      nodeName: null,
      clusterName: null,
      ...checkColumns(check),
      createdAt: now,
      updatedAt: now,
    });
    await this.write(async (em) => {
      await em.insert(Host, host);
      if (body.tags.length) await em.insert(HostTag, body.tags.map((tag) => ({ hostId: id, tag })));
    });

    await this.log.record({
      event: 'created',
      host,
      source,
      details: {
        name: { from: null, to: host.name },
        url: { from: null, to: host.url },
        tokenId: { from: null, to: host.tokenId },
        ...(host.fingerprint ? { fingerprint: { from: null, to: host.fingerprint } } : {}),
        ...(host.enabled ? {} : { enabled: { from: null, to: false } }),
        ...(body.tags.length ? { tags: { from: null, to: body.tags } } : {}),
        check: logCheck(check),
      },
    });
    return { host: toView(host, body.tags), check };
  }

  async update(
    id: string,
    body: UpdateHost,
    source: HostChangeSource,
  ): Promise<{ host: HostView; check: CheckResult | null }> {
    const before = await this.withSecret(id);
    const beforeTags = (await this.tagsOf([id])).get(id) ?? [];

    let storedSecret: string | null;
    try {
      storedSecret = this.secrets.open(before.tokenSecret, id);
    } catch (error) {
      if (!(error instanceof SecretUnreadableError)) throw error;
      storedSecret = null;
    }
    const secretChanged = body.tokenSecret !== undefined && body.tokenSecret !== storedSecret;

    const after = {
      name: body.name ?? before.name,
      url: body.url ?? before.url,
      tokenId: body.tokenId ?? before.tokenId,
      fingerprint: body.fingerprint !== undefined ? body.fingerprint : before.fingerprint,
      enabled: body.enabled ?? before.enabled,
      notes: body.notes !== undefined ? body.notes : before.notes,
    };
    // A change to how the host is reached is checked before it's saved.
    const connectionChanged =
      secretChanged ||
      after.url !== before.url ||
      after.tokenId !== before.tokenId ||
      after.fingerprint !== before.fingerprint;

    let check: CheckResult | null = null;
    if (connectionChanged) {
      const secret = body.tokenSecret ?? storedSecret;
      if (secret === null) {
        throw new BadRequestException("The stored token secret can't be read (the encryption key changed): set it again");
      }
      check = await this.check({ ...after, tokenSecret: secret });
      if (!check.ok && !body.force) throw checkFailed(check);
    }

    const set: Partial<Host> = { ...after, updatedAt: new Date() };
    if (secretChanged) set.tokenSecret = this.secrets.seal(body.tokenSecret!, id);
    if (check) Object.assign(set, checkColumns(check));
    const tagsChanged = body.tags !== undefined && body.tags.join('\n') !== beforeTags.join('\n');

    await this.write(async (em) => {
      const result = await em.update(Host, { id }, set);
      if (!result.affected) throw new NotFoundException('Host not found');
      if (tagsChanged) {
        await em.delete(HostTag, { hostId: id });
        if (body.tags!.length) await em.insert(HostTag, body.tags!.map((tag) => ({ hostId: id, tag })));
      }
    });

    const changes: Record<string, unknown> = diff(
      { ...pick(before), tags: beforeTags },
      { ...after, tags: tagsChanged ? body.tags : undefined },
    );
    const host = { id, name: after.name };
    if (Object.keys(changes).length) {
      await this.log.record({
        event: 'updated',
        host,
        source,
        details: check && !secretChanged ? { ...changes, check: logCheck(check) } : changes,
      });
    }
    if (secretChanged) {
      await this.log.record({ event: 'secret-rotated', host, source, details: check ? { check: logCheck(check) } : null });
    }
    return { host: await this.get(id), check };
  }

  /** Checks the stored configuration, records the result, and logs it. */
  async test(id: string, source: HostChangeSource): Promise<{ host: HostView; check: CheckResult }> {
    const host = await this.withSecret(id);
    let check: CheckResult;
    try {
      const { url, tokenId, fingerprint } = host;
      check = await this.check({ url, tokenId, fingerprint, tokenSecret: this.secrets.open(host.tokenSecret, id) });
    } catch (error) {
      if (!(error instanceof SecretUnreadableError)) throw error;
      check = { ok: false, code: 'secret-unreadable', message: error.message, at: new Date() };
    }
    // Only the check columns: an edit made meanwhile isn't overwritten.
    await this.hosts.update({ id }, checkColumns(check));
    await this.log.record({ event: 'connection-tested', host, source, details: logCheck(check) });
    return { host: await this.get(id), check };
  }

  /** Removes virtman's record of the host (and its tags). The Proxmox node is not contacted. */
  async delete(id: string, source: HostChangeSource): Promise<HostView> {
    const host = await this.get(id);
    // Tags go with the row (ON DELETE CASCADE).
    const result = await this.hosts.delete({ id });
    if (!result.affected) throw new NotFoundException('Host not found');
    await this.log.record({
      event: 'deleted',
      host,
      source,
      details: { url: host.url, tokenId: host.tokenId, nodeName: host.nodeName, tags: host.tags },
    });
    return host;
  }

  /** log_hosts for one host; works after deletion too, since the log keeps no foreign key. */
  auditHistory(id: string, query: LogListQuery) {
    return this.log.list(id, query);
  }

  /**
   * How to reach a host's API, secret included, and its node name (asking
   * the node if no check has found it yet). For other services that talk to
   * Proxmox; never returned by the API.
   */
  async connection(id: string): Promise<{ host: HostView; target: ProxmoxTarget; node: string }> {
    const row = await this.withSecret(id);
    let tokenSecret: string;
    try {
      tokenSecret = this.secrets.open(row.tokenSecret, id);
    } catch (error) {
      if (!(error instanceof SecretUnreadableError)) throw error;
      throw new BadRequestException(`${error.message}`);
    }
    const target: ProxmoxTarget = { url: row.url, tokenId: row.tokenId, fingerprint: row.fingerprint, tokenSecret };
    let node = row.nodeName;
    if (!node) {
      const check = await this.proxmox.probe(target);
      if (!check.ok) throw new BadGatewayException({ message: `Couldn't reach the host: ${check.message}`, code: check.code });
      node = check.node;
    }
    if (!node) {
      throw new BadGatewayException("The node's name couldn't be read: the API token needs Sys.Audit on /");
    }
    return { host: await this.get(id), target, node };
  }

  /** Waits for log writes in flight (the CLI exits right after a change). */
  flushLogs(): Promise<void> {
    return this.log.flush();
  }

  private async check(target: ProxmoxTarget): Promise<CheckResult> {
    const result = await this.proxmox.probe(target);
    return { ...result, at: new Date() };
  }

  private async withSecret(id: string): Promise<Host> {
    const host = await this.hosts.createQueryBuilder('host').addSelect('host.tokenSecret').where('host.id = :id', { id }).getOne();
    if (!host) throw new NotFoundException('Host not found');
    return host;
  }

  private async write(fn: (em: EntityManager) => Promise<void>) {
    try {
      await this.dataSource.transaction(fn);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException('A host with this name already exists');
      throw error;
    }
  }

  private async tagsOf(ids: string[]): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    if (!ids.length) return map;
    const rows = await this.hostTags.find({ where: { hostId: In(ids) }, order: { tag: 'ASC' } });
    for (const row of rows) map.set(row.hostId, [...(map.get(row.hostId) ?? []), row.tag]);
    return map;
  }
}

function pick(host: Host) {
  const { name, url, tokenId, fingerprint, enabled, notes } = host;
  return { name, url, tokenId, fingerprint, enabled, notes };
}

function toView(host: Host, tags: string[]): HostView {
  return {
    id: host.id,
    name: host.name,
    url: host.url,
    tokenId: host.tokenId,
    fingerprint: host.fingerprint,
    enabled: host.enabled,
    notes: host.notes,
    tags,
    lastCheckAt: host.lastCheckAt,
    lastCheckOk: host.lastCheckOk,
    lastCheckCode: host.lastCheckCode,
    lastCheckError: host.lastCheckError,
    pveVersion: host.pveVersion,
    nodeName: host.nodeName,
    clusterName: host.clusterName,
    createdAt: host.createdAt,
    updatedAt: host.updatedAt,
  };
}

/** The host columns a check sets. A failed check keeps the last known version and names. */
function checkColumns(check: CheckResult): Partial<Host> {
  const common = { lastCheckAt: check.at, lastCheckOk: check.ok };
  return check.ok
    ? { ...common, lastCheckCode: null, lastCheckError: null, pveVersion: check.version, nodeName: check.node, clusterName: check.cluster }
    : { ...common, lastCheckCode: check.code, lastCheckError: check.message.slice(0, 500) };
}

function logCheck(check: CheckResult): Record<string, unknown> {
  return check.ok
    ? { ok: true, version: check.version, node: check.node, cluster: check.cluster }
    : { ok: false, code: check.code, message: check.message, fingerprint: check.fingerprint };
}

/** 422 with the check, so a client can show why and offer to save anyway (or to pin the certificate). */
function checkFailed(check: Extract<CheckResult, { ok: false }>) {
  return new UnprocessableEntityException({
    statusCode: 422,
    error: 'Connection check failed',
    message: check.message,
    check,
  });
}

import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, type Repository } from 'typeorm';
import { Exclusive } from '../../database/exclusive.js';
import { isUniqueViolation } from '../../database/errors.js';
import { HostLogService, type HostChangeSource } from '../host-log.service.js';
import { Host } from '../host.entity.js';
import { HostsService } from '../hosts.service.js';
import { addressUsage, type NetworkBlueprint } from './blueprint.js';
import { HostIpPool } from './host-ip-pool.entity.js';
import { HostIp } from './host-ip.entity.js';
import { HostNetwork } from './host-network.entity.js';
import { contains, formatIpv4, parseCidr, parseIpv4, subnetKey, usableRange } from './ipv4.js';

export interface IpPoolView {
  hostId: string;
  cidr: string;
  bridge: string;
  vlan: number | null;
  gateway: string;
  enabled: boolean;
  /** Addresses that could be handed out now, by the last scan; null when the host was never scanned. */
  free: number | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Addresses reserved on one host for one holder, primary first, with how to reach them. */
export interface Reservation {
  hostId: string;
  pool: Pick<HostIpPool, 'cidr' | 'bridge' | 'vlan' | 'gateway'>;
  prefix: number;
  addresses: string[];
}

/** What a reserved address's note says, so it can be found and released again. */
export const reservationNote = (holder: string) => `virtman ${holder}`;

/** More than enough free addresses for one VM: stop counting beyond this. */
const COUNT_LIMIT = 4096;

/**
 * Each host's IP pools (the subnets new VMs from the store get addresses
 * from) and handing their addresses out.
 *
 * An address is free when the last network scan saw nothing using it and
 * virtman has no note on it (reserved or otherwise). Reserving writes a
 * reserved `host_ips` row per address, so it shows as reserved on the host's
 * network page at once, before the VM exists.
 */
@Injectable()
export class IpPoolsService {
  constructor(
    @InjectRepository(HostIpPool) private readonly pools: Repository<HostIpPool>,
    @InjectRepository(HostIp) private readonly ips: Repository<HostIp>,
    @InjectRepository(HostNetwork) private readonly networks: Repository<HostNetwork>,
    private readonly hosts: HostsService,
    private readonly exclusive: Exclusive,
    private readonly log: HostLogService,
  ) {}

  async list(hostId: string): Promise<IpPoolView[]> {
    await this.hosts.get(hostId);
    const [pools, network, notes] = await Promise.all([
      this.pools.find({ where: { hostId }, order: { cidr: 'ASC' } }),
      this.networks.findOneBy({ hostId }),
      this.ips.find({ where: { hostId }, select: { address: true } }),
    ]);
    const taken = new Set(notes.map((n) => n.address));
    return pools.map((p) => ({
      ...p,
      free: network ? freeIn(p, network.blueprint, taken, COUNT_LIMIT).length : null,
    }));
  }

  /** Adds a pool, or changes the one with this CIDR. */
  async put(hostId: string, body: { cidr: string; bridge: string; vlan: number | null; gateway: string; enabled: boolean }, source: HostChangeSource): Promise<IpPoolView> {
    const host = await this.hosts.get(hostId);
    const range = parseCidr(body.cidr);
    if (!range) throw new BadRequestException('Give the subnet as a CIDR, e.g. 203.0.113.0/28');
    if (range.prefix > 30) throw new BadRequestException('A pool needs room for a gateway and guests: /30 or bigger');
    const gateway = parseIpv4(body.gateway)!;
    if (!contains(range, gateway)) throw new BadRequestException(`The gateway ${body.gateway} isn't in ${body.cidr}`);
    const cidr = subnetKey(range);
    const now = new Date();
    const before = await this.pools.findOneBy({ hostId, cidr });
    await this.pools.upsert({ hostId, cidr, bridge: body.bridge, vlan: body.vlan, gateway: body.gateway, enabled: body.enabled, createdAt: before?.createdAt ?? now, updatedAt: now }, ['hostId', 'cidr']);
    await this.log.record({ event: before ? 'pool-updated' : 'pool-added', host, source, details: { cidr, bridge: body.bridge, vlan: body.vlan, gateway: body.gateway, enabled: body.enabled } });
    return (await this.list(hostId)).find((p) => p.cidr === cidr)!;
  }

  /** Addresses already handed out stay with their VMs. */
  async remove(hostId: string, cidr: string, source: HostChangeSource): Promise<void> {
    const host = await this.hosts.get(hostId);
    const range = parseCidr(cidr);
    const key = range ? subnetKey(range) : cidr;
    const { affected } = await this.pools.delete({ hostId, cidr: key });
    if (!affected) throw new NotFoundException('No such pool on this host');
    await this.log.record({ event: 'pool-removed', host, source, details: { cidr: key } });
  }

  /** How many addresses each host could hand out now (enabled pools, last scan), for placement. */
  async freeCounts(hostIds: string[]): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (!hostIds.length) return counts;
    const [pools, networks, notes] = await Promise.all([
      this.pools.findBy({ hostId: In(hostIds), enabled: true }),
      this.networks.findBy({ hostId: In(hostIds) }),
      this.ips.find({ where: { hostId: In(hostIds) }, select: { hostId: true, address: true } }),
    ]);
    for (const hostId of hostIds) {
      const network = networks.find((n) => n.hostId === hostId);
      if (!network) continue;
      const taken = new Set(notes.filter((n) => n.hostId === hostId).map((n) => n.address));
      // The most one pool can give: a VM's addresses all come from the same pool.
      const best = Math.max(0, ...pools.filter((p) => p.hostId === hostId).map((p) => freeIn(p, network.blueprint, taken, COUNT_LIMIT).length));
      counts.set(hostId, best);
    }
    return counts;
  }

  /**
   * Reserves `count` free addresses from one of the host's enabled pools for
   * `holder` (`order <id>`), or returns null when no pool has that many.
   *
   * Runs as one exclusive transaction with the host's row locked, so two
   * reservations on a host never pick from the same view of what's free; the
   * `host_ips` primary key backs that up (a clash rolls the whole
   * reservation back rather than sharing an address).
   */
  async reserve(hostId: string, count: number, holder: string): Promise<Reservation | null> {
    const note = reservationNote(holder);
    try {
      return await this.exclusive.run(async (tx) => {
        const host = await tx.lock(Host, { id: hostId });
        if (!host) return null;
        // Already holding some (a retried provisioning): keep them.
        const held = await tx.manager.findBy(HostIp, { hostId, note, reserved: true });
        const pools = await tx.manager.find(HostIpPool, { where: { hostId, enabled: true }, order: { cidr: 'ASC' } });
        const network = await tx.manager.findOneBy(HostNetwork, { hostId });
        if (!network) return null;
        if (held.length >= count) {
          const pool = pools.find((p) => held.every((h) => contains(parseCidr(p.cidr)!, parseIpv4(h.address)!)));
          if (pool) return toReservation(hostId, pool, sortHeld(held.map((h) => h.address)).slice(0, count));
        }
        const taken = new Set((await tx.manager.find(HostIp, { where: { hostId }, select: { address: true, note: true } })).filter((n) => n.note !== note).map((n) => n.address));
        for (const pool of pools) {
          const free = freeIn(pool, network.blueprint, taken, count);
          if (free.length < count) continue;
          await tx.manager.delete(HostIp, { hostId, note, reserved: true });
          const now = new Date();
          await tx.manager.insert(HostIp, free.map((address) => ({ hostId, address, reserved: true, note, updatedAt: now })));
          return toReservation(hostId, pool, free);
        }
        return null;
      });
    } catch (error) {
      // Someone reserved one of these between our read and our insert (only
      // possible with writes outside Exclusive): nothing was kept; try again.
      if (isUniqueViolation(error)) return null;
      throw error;
    }
  }

  /** Frees whatever `holder` reserved on the host. */
  async release(hostId: string, holder: string): Promise<number> {
    const { affected } = await this.ips.delete({ hostId, note: reservationNote(holder), reserved: true });
    return affected ?? 0;
  }
}

/**
 * Free addresses of a pool, lowest first, up to `limit`: inside the subnet's
 * usable range, not the gateway, not seen in use by the scan, and with no
 * note of virtman's (reserved or not).
 */
export function freeIn(pool: Pick<HostIpPool, 'cidr' | 'gateway'>, blueprint: NetworkBlueprint, taken: Set<string>, limit: number): string[] {
  const range = parseCidr(pool.cidr);
  if (!range) return [];
  const usage = addressUsage(blueprint);
  const gateway = parseIpv4(pool.gateway);
  const [first, last] = usableRange(range);
  const free: string[] = [];
  for (let n = first; n <= last && free.length < limit; n++) {
    if (n === gateway || usage.has(n)) continue;
    const address = formatIpv4(n);
    if (!taken.has(address)) free.push(address);
  }
  return free;
}

function toReservation(hostId: string, pool: HostIpPool, addresses: string[]): Reservation {
  return {
    hostId,
    pool: { cidr: pool.cidr, bridge: pool.bridge, vlan: pool.vlan, gateway: pool.gateway },
    prefix: parseCidr(pool.cidr)!.prefix,
    addresses,
  };
}

const sortHeld = (addresses: string[]) => addresses.sort((a, b) => parseIpv4(a)! - parseIpv4(b)!);

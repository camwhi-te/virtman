import { BadGatewayException, BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import type { Page } from '../../common/list-query.js';
import { HostLogService, type HostChangeSource } from '../host-log.service.js';
import { HostsService } from '../hosts.service.js';
import { ProbeError, ProxmoxClient, type ProxmoxTarget } from '../proxmox-client.js';
import {
  addressUsage,
  buildBlueprint,
  guestLabel,
  subnetAddresses,
  summarizeSubnet,
  type AddressNote,
  type AddressRow,
  type NetworkBlueprint,
  type RawGuest,
  type RawInterface,
  type RuntimeAddress,
  type SubnetSummary,
} from './blueprint.js';
import { agentEnabled, parseLxcNics, parseQemuNics } from './guest-config.js';
import { HostIp } from './host-ip.entity.js';
import { HostNetwork } from './host-network.entity.js';
import { contains, parseCidr, parseIpv4, subnetKey } from './ipv4.js';
import type { IpListQuery, UpdateIp } from './network.schemas.js';

/** The blueprint with each subnet's usage counts. */
export interface NetworkView extends Omit<NetworkBlueprint, 'subnets'> {
  subnets: SubnetSummary[];
}

/** Guests read at once while scanning: enough to be quick, few enough not to load the node. */
const CONCURRENCY = 4;

/**
 * A host's network as Proxmox describes it, read-only: interfaces, subnets,
 * guests and every IPv4 address with what uses it. Virtman adds only its
 * own notes (reserved, a note) per address, logged to log_hosts.
 */
@Injectable()
export class HostNetworkService {
  constructor(
    @InjectRepository(HostNetwork) private readonly networks: Repository<HostNetwork>,
    @InjectRepository(HostIp) private readonly ips: Repository<HostIp>,
    private readonly hosts: HostsService,
    private readonly proxmox: ProxmoxClient,
    private readonly log: HostLogService,
  ) {}

  /** The last scan, or null if the host was never scanned. */
  async get(hostId: string): Promise<NetworkView | null> {
    await this.hosts.get(hostId);
    const row = await this.networks.findOneBy({ hostId });
    return row ? this.view(hostId, row.blueprint) : null;
  }

  /** Reads the node's network and guests from Proxmox now, and keeps the result. */
  async scan(hostId: string): Promise<NetworkView> {
    const { target, node } = await this.hosts.connection(hostId);
    const blueprint = await this.read(target, node);
    await this.networks.upsert({ hostId, scannedAt: new Date(blueprint.scannedAt), blueprint }, ['hostId']);
    return this.view(hostId, blueprint);
  }

  /** The addresses of the last scan's subnets (one subnet, or all), filtered and paged. */
  async listIps(hostId: string, query: IpListQuery): Promise<Page<AddressRow>> {
    const blueprint = await this.blueprint(hostId);
    const subnets = query.subnet
      ? blueprint.subnets.filter((s) => s.cidr === cidrKey(query.subnet!))
      : blueprint.subnets;
    if (query.subnet && !subnets.length) throw new BadRequestException(`${query.subnet} isn't one of this host's subnets`);

    const usage = addressUsage(blueprint);
    const notes = await this.notes(hostId);
    let rows = subnets.flatMap((s) => subnetAddresses(s, usage, notes));

    if (query.status) rows = rows.filter((r) => matches(r, query.status!));
    if (query.search) {
      const term = query.search.toLowerCase();
      rows = rows.filter(
        (r) =>
          r.address.includes(term) ||
          r.note?.toLowerCase().includes(term) ||
          r.users.some((u) => (u.kind === 'qemu' || u.kind === 'lxc') && (String(u.vmid) === term || u.name?.toLowerCase().includes(term))),
      );
    }
    if (query.order === 'desc') rows.reverse();

    const total = rows.length;
    const start = (query.page - 1) * query.pageSize;
    return {
      items: rows.slice(start, start + query.pageSize),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  /** Reserves or releases an address, or sets its note. Only addresses in the host's subnets. */
  async updateIp(hostId: string, address: string, body: UpdateIp, source: HostChangeSource): Promise<AddressRow> {
    const host = await this.hosts.get(hostId);
    const blueprint = await this.blueprint(hostId);
    const n = parseIpv4(address)!;
    const subnet = blueprint.subnets.find((s) => contains(parseCidr(s.cidr)!, n));
    if (!subnet) throw new BadRequestException(`${address} isn't in any of this host's subnets`);

    const before = await this.ips.findOneBy({ hostId, address });
    const reserved = body.reserved ?? before?.reserved ?? false;
    const note = body.note !== undefined ? body.note : (before?.note ?? null);
    if (!reserved && !note) {
      await this.ips.delete({ hostId, address });
    } else {
      await this.ips.upsert({ hostId, address, reserved, note, updatedAt: new Date() }, ['hostId', 'address']);
    }

    const details: Record<string, unknown> = { address };
    if ((before?.reserved ?? false) !== reserved) details.reserved = { from: before?.reserved ?? false, to: reserved };
    if ((before?.note ?? null) !== note) details.note = { from: before?.note ?? null, to: note };
    if (Object.keys(details).length > 1) await this.log.record({ event: 'ip-updated', host, source, details });

    const notes = await this.notes(hostId);
    return subnetAddresses(subnet, addressUsage(blueprint), notes).find((r) => r.address === address) ??
      // An address of a big subnet that's no longer notable.
      { address, subnet: subnet.cidr, interface: subnet.interface, status: 'free', users: [], reserved: false, note: null, noteUpdatedAt: null };
  }

  private async blueprint(hostId: string): Promise<NetworkBlueprint> {
    await this.hosts.get(hostId);
    const row = await this.networks.findOneBy({ hostId });
    if (!row) throw new NotFoundException("This host's network hasn't been scanned yet");
    return row.blueprint;
  }

  private async notes(hostId: string): Promise<Map<string, AddressNote>> {
    const rows = await this.ips.findBy({ hostId });
    return new Map(rows.map((r) => [r.address, { reserved: r.reserved, note: r.note, updatedAt: r.updatedAt }]));
  }

  private async view(hostId: string, blueprint: NetworkBlueprint): Promise<NetworkView> {
    const usage = addressUsage(blueprint);
    const notes = await this.notes(hostId);
    return { ...blueprint, subnets: blueprint.subnets.map((s) => summarizeSubnet(s, usage, notes)) };
  }

  /** Everything the blueprint needs from Proxmox. Problems with single guests become warnings. */
  private async read(target: ProxmoxTarget, node: string): Promise<NetworkBlueprint> {
    const base = `/nodes/${encodeURIComponent(node)}`;
    const get = <T>(path: string) => this.proxmox.get<T>(target, `${base}${path}`);
    type Listed = { vmid: number | string; name?: string; status?: string; template?: number };

    let interfaces: RawInterface[];
    let qemu: Listed[];
    let lxc: Listed[];
    try {
      [interfaces, qemu, lxc] = await Promise.all([get<RawInterface[]>('/network'), get<Listed[]>('/qemu'), get<Listed[]>('/lxc')]);
    } catch (error) {
      if (!(error instanceof ProbeError)) throw error;
      const hint = error.code === 'forbidden' ? ' (the token needs Sys.Audit and VM.Audit, e.g. the PVEAuditor role)' : '';
      throw new BadGatewayException({ message: `Couldn't read the node's network: ${error.message}${hint}`, code: error.code });
    }

    const warnings: string[] = [];
    const listed = [
      ...qemu.map((g) => ({ ...g, type: 'qemu' as const })),
      ...lxc.map((g) => ({ ...g, type: 'lxc' as const })),
    ].filter((g) => !g.template); // templates hold no addresses of their own

    const guests = await mapLimit(listed, CONCURRENCY, async (g): Promise<RawGuest | null> => {
      const vmid = Number(g.vmid);
      const label = guestLabel({ type: g.type, vmid, name: g.name ?? null });
      let config: Record<string, unknown>;
      try {
        config = await get<Record<string, unknown>>(`/${g.type}/${vmid}/config`);
      } catch (error) {
        if (!(error instanceof ProbeError)) throw error;
        warnings.push(`${label}: its config couldn't be read (${error.message}).`);
        return null;
      }
      const running = g.status === 'running';
      let runtime: RuntimeAddress[] = [];
      if (running && (g.type === 'lxc' || agentEnabled(config))) {
        try {
          runtime = g.type === 'qemu' ? await this.agentAddresses(get, vmid) : await this.lxcAddresses(get, vmid);
        } catch (error) {
          if (!(error instanceof ProbeError)) throw error;
          warnings.push(
            g.type === 'qemu'
              ? `${label}: the guest agent didn't answer, so only configured addresses are known.`
              : `${label}: its running addresses couldn't be read (${error.message}).`,
          );
        }
      }
      return {
        vmid,
        type: g.type,
        name: g.name ?? (typeof config.name === 'string' ? config.name : typeof config.hostname === 'string' ? config.hostname : null),
        status: g.status ?? 'unknown',
        nics: g.type === 'qemu' ? parseQemuNics(config) : parseLxcNics(config),
        runtime,
      };
    });

    return buildBlueprint(node, interfaces, guests.filter((g): g is RawGuest => g !== null), warnings);
  }

  private async agentAddresses(get: <T>(path: string) => Promise<T>, vmid: number): Promise<RuntimeAddress[]> {
    type AgentIface = {
      name: string;
      'hardware-address'?: string;
      'ip-addresses'?: { 'ip-address-type': string; 'ip-address': string; prefix?: number }[];
    };
    const data = await get<{ result?: AgentIface[] }>(`/qemu/${vmid}/agent/network-get-interfaces`);
    return (data.result ?? [])
      .filter((i) => i.name !== 'lo')
      .flatMap((i) =>
        (i['ip-addresses'] ?? [])
          .filter((a) => a['ip-address-type'] === 'ipv4')
          .map((a) => ({
            mac: i['hardware-address']?.toUpperCase() ?? null,
            address: a.prefix !== undefined ? `${a['ip-address']}/${a.prefix}` : a['ip-address'],
          })),
      );
  }

  private async lxcAddresses(get: <T>(path: string) => Promise<T>, vmid: number): Promise<RuntimeAddress[]> {
    type LxcIface = { name: string; hwaddr?: string; inet?: string };
    const data = await get<LxcIface[]>(`/lxc/${vmid}/interfaces`);
    return data
      .filter((i) => i.name !== 'lo' && i.inet)
      .flatMap((i) => i.inet!.split(/[\s,]+/).filter(Boolean).map((address) => ({ mac: i.hwaddr?.toUpperCase() ?? null, address })));
  }
}

function matches(row: AddressRow, filter: NonNullable<IpListQuery['status']>): boolean {
  switch (filter) {
    case 'free':
      return row.status === 'free';
    case 'used':
      return ['gateway', 'host', 'guest', 'conflict'].includes(row.status);
    case 'reserved':
      return row.reserved;
    case 'conflict':
      return row.status === 'conflict';
    case 'noted':
      return !!row.note;
  }
}

/** `203.0.113.5/27` → `203.0.113.0/27`. */
const cidrKey = (text: string) => subnetKey(parseCidr(text)!);

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

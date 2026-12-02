import type { HostChangeSource } from '../hosts/host-log.service.js';
import type { HostsService } from '../hosts/hosts.service.js';
import { describeUser, guestLabel, type AddressRow, type AddressUser } from '../hosts/network/blueprint.js';
import type { HostNetworkService, NetworkView } from '../hosts/network/host-network.service.js';
import { ipListQuerySchema, ipv4Schema, updateIpSchema } from '../hosts/network/network.schemas.js';
import { CliError, type CommandIo } from './user.commands.js';

const CLI: HostChangeSource = { actor: null, via: 'cli' };

export interface NetworkServices {
  hosts: HostsService;
  network: HostNetworkService;
}

// --------------------------------------------------------------- host:network

/** The blueprint as a tree: interfaces → subnets → guests, then warnings. */
export async function showNetwork(
  services: NetworkServices,
  idOrName: string | undefined,
  options: { scan?: boolean },
  io: CommandIo,
): Promise<void> {
  const host = await services.hosts.find(required(idOrName, 'a host name or id'));
  let net = options.scan ? await services.network.scan(host.id) : await services.network.get(host.id);
  if (!net) {
    io.print('Not scanned yet; scanning now.');
    net = await services.network.scan(host.id);
  }
  printBlueprint(io, host.name, net);
}

export function printBlueprint(io: CommandIo, hostName: string, net: NetworkView) {
  io.print(`${hostName} (node ${net.node}), scanned ${net.scannedAt.slice(0, 16).replace('T', ' ')}Z`);
  const placed = new Set<string>();
  const subnetsOn = (iface: string) => net.subnets.filter((s) => s.interface === iface);
  const guestsOn = (iface: string) =>
    net.guests.flatMap((g) => g.nics.filter((n) => n.bridge === iface).map((n) => ({ g, n })));

  for (const i of net.interfaces) {
    const facts = [i.type, i.active ? null : 'inactive', i.ports.length ? `ports ${i.ports.join(' ')}` : null, i.vlanAware ? 'VLAN-aware' : null, i.comments]
      .filter(Boolean)
      .join(', ');
    io.print(`\n${i.name}  ${facts}`);
    for (const s of subnetsOn(i.name)) {
      placed.add(s.cidr);
      io.print(`  ${subnetLine(s)}`);
    }
    for (const { g, n } of guestsOn(i.name)) {
      const addrs = n.addresses.map((a) => a.address.split('/')[0] + (a.source === 'runtime' ? '*' : '')).join(', ');
      io.print(`  └ ${guestLabel(g)} ${n.id}${n.vlan ? ` vlan ${n.vlan}` : ''}: ${addrs || (n.dhcp ? 'DHCP' : 'no IPv4')}  [${g.status}]`);
    }
  }
  const unplaced = net.subnets.filter((s) => !placed.has(s.cidr));
  if (unplaced.length) {
    io.print('\nOther subnets');
    for (const s of unplaced) io.print(`  ${subnetLine(s)}`);
  }
  if (net.warnings.length) {
    io.print('\nWarnings');
    for (const w of net.warnings) io.print(`  ! ${w}`);
  }
  io.print('\n* reported by the running guest (agent / container), not its config');
}

function subnetLine(s: NetworkView['subnets'][number]): string {
  const parts = [
    s.gateway ? `gw ${s.gateway}` : 'no gateway known',
    s.hostAddress ? `node ${s.hostAddress}` : 'seen via guests',
    `${s.used} used, ${s.reserved} reserved, ${s.free} free of ${s.usable}`,
    s.conflicts ? `${s.conflicts} CONFLICT${s.conflicts === 1 ? '' : 'S'}` : null,
  ];
  return `${s.cidr}  ${parts.filter(Boolean).join(' · ')}`;
}

// ------------------------------------------------------------------- host:ips

export async function listIps(
  services: NetworkServices,
  idOrName: string | undefined,
  options: Record<string, string | undefined>,
  io: CommandIo,
): Promise<void> {
  const host = await services.hosts.find(required(idOrName, 'a host name or id'));
  const parsed = ipListQuerySchema.safeParse({
    subnet: options.subnet,
    status: options.status,
    search: options.search,
    order: options.order,
    page: options.page,
    pageSize: options['page-size'] ?? '100',
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new CliError(`Invalid --${String(issue?.path[0] ?? 'option')}: ${issue?.message}`);
  }
  const page = await services.network.listIps(host.id, parsed.data);
  if (!page.items.length) {
    io.print(page.total ? `Page ${page.page} is past the last page (${page.totalPages}).` : 'No addresses match.');
    return;
  }
  const rows = page.items.map((r) => [r.address, r.subnet, r.status, usedBy(r), r.note ?? '']);
  printTable(io, ['ADDRESS', 'SUBNET', 'STATUS', 'USED BY', 'NOTE'], rows);
  io.print(`\nPage ${page.page} of ${page.totalPages} · ${page.total} address${page.total === 1 ? '' : 'es'}`);
}

function usedBy(r: AddressRow): string {
  return r.users.map((u: AddressUser) => (u.kind === 'qemu' || u.kind === 'lxc') && u.nic ? `${describeUser(u)} ${u.nic}` : describeUser(u)).join(', ') || '-';
}

// -------------------------------------------------------------------- host:ip

/** Reserve/release an address or set its note: virtman's own record, nothing changes on the node. */
export async function updateIp(
  services: NetworkServices,
  idOrName: string | undefined,
  address: string | undefined,
  options: { reserve?: boolean; release?: boolean; note?: string },
  io: CommandIo,
): Promise<void> {
  const host = await services.hosts.find(required(idOrName, 'a host name or id'));
  const ip = ipv4Schema.safeParse(required(address, 'an IPv4 address'));
  if (!ip.success) throw new CliError(`Invalid address: ${ip.error.issues[0]?.message}`);
  if (options.reserve && options.release) throw new CliError('Pass --reserve or --release, not both.');
  const body = updateIpSchema.safeParse({
    reserved: options.reserve ? true : options.release ? false : undefined,
    note: options.note,
  });
  if (!body.success) throw new CliError('Nothing to change: pass --reserve, --release or --note (--note "" removes it).');
  const row = await services.network.updateIp(host.id, ip.data, body.data, CLI);
  io.print(`${row.address} (${row.subnet}): ${row.status}${row.note ? ` · ${row.note}` : ''}`);
}

function required(value: string | undefined, what: string): string {
  if (!value) throw new CliError(`Give ${what}.`);
  return value;
}

function printTable(io: CommandIo, head: string[], rows: string[][]) {
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd();
  io.print(line(head));
  for (const row of rows) io.print(line(row));
}

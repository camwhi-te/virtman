import type { GuestNicConfig } from './guest-config.js';
import { contains, formatIpv4, parseCidr, parseIpv4, subnetKey, usableRange, type Ipv4Cidr } from './ipv4.js';

/*
 * A host's network as Proxmox describes it, and every IPv4 address in its
 * subnets with what uses it. Virtman only reads this: it never changes the
 * node's network configuration.
 *
 * Subnets come from the node's own interface addresses (`source: host`) and,
 * for bridges where the node has no address of its own (common for routed
 * public blocks), from the static addresses its guests are configured with
 * or report through the guest agent (`source: guests`).
 */

// ------------------------------------------------------------- raw inputs

/** An entry of GET /nodes/{node}/network (only what's used). */
export interface RawInterface {
  iface: string;
  type: string;
  active?: number;
  cidr?: string;
  gateway?: string;
  bridge_ports?: string;
  bridge_vlan_aware?: number;
  slaves?: string;
  'vlan-raw-device'?: string;
  'vlan-id'?: number | string;
  comments?: string;
}

/** A guest's address as the running guest reports it (QEMU agent or LXC interfaces). */
export interface RuntimeAddress {
  mac: string | null;
  /** CIDR when the prefix is known, else a bare address. */
  address: string;
}

export interface RawGuest {
  vmid: number;
  type: 'qemu' | 'lxc';
  name: string | null;
  status: string;
  nics: GuestNicConfig[];
  runtime: RuntimeAddress[];
}

// --------------------------------------------------------------- snapshot

export interface BlueprintInterface {
  name: string;
  /** `bridge`, `eth`, `bond`, `vlan`, `OVSBridge`, … as Proxmox reports it. */
  type: string;
  active: boolean;
  cidr: string | null;
  gateway: string | null;
  /** Bridge ports or bond slaves. */
  ports: string[];
  vlanAware: boolean;
  vlanId: number | null;
  vlanRawDevice: string | null;
  comments: string | null;
}

export interface BlueprintSubnet {
  /** `203.0.113.0/27` */
  cidr: string;
  /** The interface (usually a bridge) it lives on, when known. */
  interface: string | null;
  gateway: string | null;
  /** The node's own address in it, if any. */
  hostAddress: string | null;
  source: 'host' | 'guests';
}

export interface BlueprintAddress {
  address: string;
  /** Where it was found: the guest's config, or the running guest (agent / LXC). */
  source: 'config' | 'runtime';
}

export interface BlueprintGuestNic {
  id: string;
  bridge: string | null;
  vlan: number | null;
  mac: string | null;
  dhcp: boolean;
  gateway: string | null;
  addresses: BlueprintAddress[];
}

export interface BlueprintGuest {
  vmid: number;
  type: 'qemu' | 'lxc';
  name: string | null;
  status: string;
  nics: BlueprintGuestNic[];
  /** Addresses the running guest reports on a NIC that doesn't match its config. */
  otherAddresses: BlueprintAddress[];
}

/** The last scan of a host's network, as stored. */
export interface NetworkBlueprint {
  node: string;
  scannedAt: string;
  interfaces: BlueprintInterface[];
  subnets: BlueprintSubnet[];
  guests: BlueprintGuest[];
  warnings: string[];
}

const IGNORED = (n: number) =>
  formatIpv4(n).startsWith('127.') || formatIpv4(n).startsWith('169.254.') || n === 0;

const natural = new Intl.Collator('en', { numeric: true }).compare;

export function buildBlueprint(
  node: string,
  rawInterfaces: RawInterface[],
  rawGuests: RawGuest[],
  warnings: string[] = [],
  scannedAt = new Date(),
): NetworkBlueprint {
  const interfaces: BlueprintInterface[] = rawInterfaces
    .filter((i) => i.iface !== 'lo')
    .map((i) => ({
      name: i.iface,
      type: i.type,
      active: !!i.active,
      cidr: i.cidr && parseCidr(i.cidr) ? i.cidr : null,
      gateway: i.gateway && parseIpv4(i.gateway) !== null ? i.gateway : null,
      ports: (i.bridge_ports ?? i.slaves ?? '').split(/\s+/).filter((p) => p && p !== 'none'),
      vlanAware: !!i.bridge_vlan_aware,
      vlanId: i['vlan-id'] !== undefined && i['vlan-id'] !== '' ? Number(i['vlan-id']) : null,
      vlanRawDevice: i['vlan-raw-device'] ?? null,
      comments: i.comments?.trim() || null,
    }))
    .sort((a, b) => natural(a.name, b.name));

  const subnets = new Map<string, BlueprintSubnet & { range: Ipv4Cidr }>();
  const addSubnet = (cidrText: string, iface: string | null, gateway: string | null, hostAddress: string | null, source: BlueprintSubnet['source']) => {
    const cidr = parseCidr(cidrText);
    if (!cidr || cidr.prefix === 32 || IGNORED(cidr.network)) return;
    const key = subnetKey(cidr);
    const gw = gateway !== null && contains(cidr, parseIpv4(gateway) ?? -1) ? gateway : null;
    const existing = subnets.get(key);
    if (existing) {
      existing.gateway ??= gw;
      existing.interface ??= iface;
      return;
    }
    subnets.set(key, { cidr: key, interface: iface, gateway: gw, hostAddress, source, range: cidr });
  };

  for (const i of interfaces) {
    if (i.cidr) addSubnet(i.cidr, i.name, i.gateway, i.cidr.split('/')[0], 'host');
  }

  const guests: BlueprintGuest[] = rawGuests
    .map((g) => {
      const byMac = new Map(g.nics.filter((n) => n.mac).map((n) => [n.mac!, n.id]));
      const nics: BlueprintGuestNic[] = g.nics.map((n) => ({
        id: n.id,
        bridge: n.bridge,
        vlan: n.vlan,
        mac: n.mac,
        dhcp: n.dhcp,
        gateway: n.gateway,
        addresses: n.ipv4 ? [{ address: n.ipv4, source: 'config' as const }] : [],
      }));
      const otherAddresses: BlueprintAddress[] = [];
      for (const r of g.runtime) {
        const n = parseIpv4(r.address.split('/')[0]);
        if (n === null || IGNORED(n)) continue;
        const nicId = r.mac ? byMac.get(r.mac.toUpperCase()) : undefined;
        const target = nicId ? nics.find((x) => x.id === nicId)!.addresses : otherAddresses;
        // The same address in config and at runtime is one address.
        if (!target.some((a) => a.address.split('/')[0] === r.address.split('/')[0])) {
          target.push({ address: r.address, source: 'runtime' });
        }
      }
      return { vmid: g.vmid, type: g.type, name: g.name, status: g.status, nics, otherAddresses };
    })
    .sort((a, b) => a.vmid - b.vmid);

  // Subnets the node has no address in, seen through its guests.
  for (const g of guests) {
    for (const n of g.nics) {
      for (const a of n.addresses) addSubnet(a.address, n.bridge, n.gateway, null, 'guests');
    }
  }

  const sorted = [...subnets.values()].sort((a, b) => a.range.network - b.range.network || a.range.prefix - b.range.prefix);
  const blueprint: NetworkBlueprint = {
    node,
    scannedAt: scannedAt.toISOString(),
    interfaces,
    subnets: sorted.map(({ range: _range, ...s }) => s),
    guests,
    warnings: [...warnings],
  };

  // Addresses outside every subnet, and addresses used twice.
  const usage = addressUsage(blueprint);
  for (const g of guests) {
    for (const a of allAddresses(g)) {
      const n = parseIpv4(a.address.split('/')[0])!;
      if (!sorted.some((s) => contains(s.range, n))) {
        blueprint.warnings.push(`${guestLabel(g)} uses ${formatIpv4(n)}, which isn't in any subnet on this host.`);
      }
    }
  }
  for (const [n, users] of usage) {
    const claims = claimants(users);
    if (claims.length > 1) {
      blueprint.warnings.push(`${formatIpv4(n)} is used by ${claims.map(describeUser).join(' and ')}.`);
    }
  }
  return blueprint;
}

// ---------------------------------------------------------------- usage

export type AddressUser =
  | { kind: 'node'; interface: string }
  | { kind: 'gateway'; subnet: string }
  | { kind: 'qemu' | 'lxc'; vmid: number; name: string | null; nic: string | null; source: 'config' | 'runtime' };

function allAddresses(g: BlueprintGuest): (BlueprintAddress & { nic: string | null })[] {
  return [
    ...g.nics.flatMap((n) => n.addresses.map((a) => ({ ...a, nic: n.id }))),
    ...g.otherAddresses.map((a) => ({ ...a, nic: null })),
  ];
}

export const guestLabel = (g: { type: 'qemu' | 'lxc'; vmid: number; name: string | null }) =>
  `${g.type === 'qemu' ? 'VM' : 'CT'} ${g.vmid}${g.name ? ` (${g.name})` : ''}`;

export function describeUser(u: AddressUser): string {
  if (u.kind === 'node') return `the node (${u.interface})`;
  if (u.kind === 'gateway') return 'the gateway';
  return guestLabel({ type: u.kind, vmid: u.vmid, name: u.name });
}

/**
 * What actually claims the address, to tell a conflict: the node acting as
 * its guests' gateway (NAT and routed setups) is one claim, not two.
 */
function claimants(users: AddressUser[]): AddressUser[] {
  const distinct = distinctUsers(users);
  return distinct.some((u) => u.kind === 'node') ? distinct.filter((u) => u.kind !== 'gateway') : distinct;
}

/** One entry per thing using the address: a guest found in config and at runtime counts once. */
function distinctUsers(users: AddressUser[]): AddressUser[] {
  const seen = new Set<string>();
  return users.filter((u) => {
    const key = u.kind === 'node' ? 'node' : u.kind === 'gateway' ? 'gateway' : `${u.kind}:${u.vmid}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Every address in use, and by what. */
export function addressUsage(blueprint: NetworkBlueprint): Map<number, AddressUser[]> {
  const usage = new Map<number, AddressUser[]>();
  const add = (address: string, user: AddressUser) => {
    const n = parseIpv4(address.split('/')[0]);
    if (n === null) return;
    usage.set(n, [...(usage.get(n) ?? []), user]);
  };
  for (const i of blueprint.interfaces) if (i.cidr) add(i.cidr, { kind: 'node', interface: i.name });
  for (const s of blueprint.subnets) if (s.gateway) add(s.gateway, { kind: 'gateway', subnet: s.cidr });
  for (const g of blueprint.guests) {
    for (const a of allAddresses(g)) {
      add(a.address, { kind: g.type, vmid: g.vmid, name: g.name, nic: a.nic, source: a.source });
    }
  }
  return usage;
}

// ------------------------------------------------------------- addresses

export const ADDRESS_STATUSES = ['network', 'broadcast', 'gateway', 'host', 'guest', 'conflict', 'reserved', 'free'] as const;
export type AddressStatus = (typeof ADDRESS_STATUSES)[number];

/** What virtman records about an address of its own accord. */
export interface AddressNote {
  reserved: boolean;
  note: string | null;
  updatedAt: Date;
}

export interface AddressRow {
  address: string;
  subnet: string;
  interface: string | null;
  status: AddressStatus;
  users: AddressUser[];
  reserved: boolean;
  note: string | null;
  noteUpdatedAt: Date | null;
}

/** Subnets bigger than this list only their notable addresses (in use, reserved, noted). */
export const MAX_ENUMERATED = 4096;

export function statusOf(n: number, subnet: Ipv4Cidr, users: AddressUser[], note: AddressNote | undefined): AddressStatus {
  const distinct = claimants(users);
  if (distinct.length > 1) return 'conflict';
  if (subnet.prefix < 31 && n === subnet.network) return distinct.length ? 'conflict' : 'network';
  if (subnet.prefix < 31 && n === subnet.broadcast) return distinct.length ? 'conflict' : 'broadcast';
  const [user] = distinct;
  if (user?.kind === 'gateway') return 'gateway';
  if (user?.kind === 'node') return 'host';
  if (user) return 'guest';
  return note?.reserved ? 'reserved' : 'free';
}

/** Every address of a subnet (or just the notable ones of a big subnet), with its status. */
export function subnetAddresses(
  subnet: BlueprintSubnet,
  usage: Map<number, AddressUser[]>,
  notes: Map<string, AddressNote>,
): AddressRow[] {
  const range = parseCidr(subnet.cidr)!;
  const size = range.broadcast - range.network + 1;
  const row = (n: number): AddressRow => {
    const address = formatIpv4(n);
    const users = usage.get(n) ?? [];
    const note = notes.get(address);
    return {
      address,
      subnet: subnet.cidr,
      interface: subnet.interface,
      status: statusOf(n, range, users, note),
      users: distinctUsers(users),
      reserved: note?.reserved ?? false,
      note: note?.note ?? null,
      noteUpdatedAt: note?.updatedAt ?? null,
    };
  };
  if (size <= MAX_ENUMERATED) {
    return Array.from({ length: size }, (_, i) => row(range.network + i));
  }
  const notable = new Set<number>();
  for (const n of usage.keys()) if (contains(range, n)) notable.add(n);
  for (const a of notes.keys()) {
    const n = parseIpv4(a);
    if (n !== null && contains(range, n)) notable.add(n);
  }
  return [...notable].sort((a, b) => a - b).map(row);
}

export interface SubnetSummary extends BlueprintSubnet {
  prefix: number;
  size: number;
  /** Addresses guests could use (all but network and broadcast). */
  usable: number;
  used: number;
  reserved: number;
  free: number;
  conflicts: number;
  /** Whether every address is listed (false for subnets bigger than MAX_ENUMERATED). */
  enumerated: boolean;
}

/** Counts per subnet, for the blueprint's usage bars. Exact for any size. */
export function summarizeSubnet(
  subnet: BlueprintSubnet,
  usage: Map<number, AddressUser[]>,
  notes: Map<string, AddressNote>,
): SubnetSummary {
  const range = parseCidr(subnet.cidr)!;
  const [first, last] = usableRange(range);
  const size = range.broadcast - range.network + 1;
  let used = 0;
  let reserved = 0;
  let conflicts = 0;
  for (const r of subnetAddresses(subnet, usage, notes)) {
    const n = parseIpv4(r.address)!;
    if (n < first || n > last) {
      if (r.status === 'conflict') conflicts++;
      continue;
    }
    if (r.status === 'conflict') conflicts++;
    if (r.status === 'reserved') reserved++;
    else if (r.status !== 'free') used++;
  }
  const usable = last - first + 1;
  return {
    ...subnet,
    prefix: range.prefix,
    size,
    usable,
    used,
    reserved,
    free: usable - used - reserved,
    conflicts,
    enumerated: size <= MAX_ENUMERATED,
  };
}

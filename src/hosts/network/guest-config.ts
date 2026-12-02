import { parseCidr, parseIpv4 } from './ipv4.js';

/**
 * Parsers for the network parts of Proxmox guest configs, which are
 * comma-separated `key=value` strings:
 *
 *   QEMU  net0:      virtio=BC:24:11:AA:BB:CC,bridge=vmbr0,firewall=1,tag=10
 *         ipconfig0: ip=203.0.113.10/27,gw=203.0.113.1            (cloud-init)
 *   LXC   net0:      name=eth0,bridge=vmbr0,hwaddr=BC:24:…,ip=10.0.0.5/24,gw=10.0.0.1,type=veth
 */

/** One guest NIC as its config describes it. */
export interface GuestNicConfig {
  /** `net0`, `net1`, … */
  id: string;
  bridge: string | null;
  vlan: number | null;
  mac: string | null;
  /** Static IPv4 address in CIDR form, if one is configured. */
  ipv4: string | null;
  gateway: string | null;
  /** The guest gets its address by DHCP (no static IPv4 to read). */
  dhcp: boolean;
}

const QEMU_MODELS = ['virtio', 'e1000', 'e1000e', 'rtl8139', 'vmxnet3', 'ne2k_pci', 'ne2k_isa', 'pcnet', 'i82551', 'i82557b', 'i82559er'];

/** A config value as text: Proxmox sends strings and numbers here. */
const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');

export function parseOptions(value: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const part of value.split(',')) {
    const eq = part.indexOf('=');
    if (eq > 0) map.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
    else if (part.trim()) map.set(part.trim(), '');
  }
  return map;
}

/** The netN keys of a config, in order. */
function netKeys(config: Record<string, unknown>): string[] {
  return Object.keys(config)
    .filter((k) => /^net\d+$/.test(k))
    .sort((a, b) => Number(a.slice(3)) - Number(b.slice(3)));
}

function staticIpv4(ip: string | undefined): { ipv4: string | null; dhcp: boolean } {
  if (!ip) return { ipv4: null, dhcp: false };
  if (ip === 'dhcp') return { ipv4: null, dhcp: true };
  const cidr = parseCidr(ip);
  if (cidr) return { ipv4: ip, dhcp: false };
  // A bare address (no prefix) still says which IP is taken.
  return { ipv4: parseIpv4(ip) !== null ? `${ip}/32` : null, dhcp: false };
}

function vlan(tag: string | undefined): number | null {
  return tag && /^\d+$/.test(tag) ? Number(tag) : null;
}

/** A QEMU VM's NICs: netN for the bridge and MAC, ipconfigN (cloud-init) for the address. */
export function parseQemuNics(config: Record<string, unknown>): GuestNicConfig[] {
  return netKeys(config).map((id) => {
    const net = parseOptions(text(config[id]));
    const model = QEMU_MODELS.find((m) => net.has(m));
    const ipconfig = parseOptions(text(config[`ipconfig${id.slice(3)}`]));
    return {
      id,
      bridge: net.get('bridge') ?? null,
      vlan: vlan(net.get('tag')),
      mac: model ? net.get(model)!.toUpperCase() || null : null,
      ...staticIpv4(ipconfig.get('ip')),
      gateway: ipconfig.get('gw') ?? null,
    };
  });
}

/** A container's NICs: everything is in netN. */
export function parseLxcNics(config: Record<string, unknown>): GuestNicConfig[] {
  return netKeys(config).map((id) => {
    const net = parseOptions(text(config[id]));
    return {
      id,
      bridge: net.get('bridge') ?? null,
      vlan: vlan(net.get('tag')),
      mac: net.get('hwaddr')?.toUpperCase() || null,
      ...staticIpv4(net.get('ip')),
      gateway: net.get('gw') ?? null,
    };
  });
}

/** Whether a QEMU config enables the guest agent (`agent: 1` or `agent: enabled=1,…`). */
export function agentEnabled(config: Record<string, unknown>): boolean {
  const agent = text(config.agent);
  if (!agent) return false;
  const options = parseOptions(agent);
  return agent === '1' || options.has('1') || options.get('enabled') === '1';
}

/**
 * IPv4 arithmetic on unsigned 32-bit integers. Only what the network
 * blueprint needs: parse, format, and subnet bounds.
 */

const OCTET = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

/** `10.0.0.5` → 167772165, or null when it isn't a dotted-quad IPv4 address. */
export function parseIpv4(text: string): number | null {
  const parts = text.trim().split('.');
  if (parts.length !== 4 || !parts.every((p) => OCTET.test(p))) return null;
  return parts.reduce((n, p) => n * 256 + Number(p), 0);
}

export function formatIpv4(n: number): string {
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

export interface Ipv4Cidr {
  /** The address as written (`10.0.0.5` in `10.0.0.5/24`). */
  address: number;
  prefix: number;
  /** First address of the subnet. */
  network: number;
  /** Last address of the subnet. */
  broadcast: number;
}

/** `10.0.0.5/24` → its address, prefix and subnet bounds; null if it isn't IPv4 CIDR. */
export function parseCidr(text: string): Ipv4Cidr | null {
  const [addr, prefixText, ...rest] = text.trim().split('/');
  if (rest.length || prefixText === undefined || !/^\d{1,2}$/.test(prefixText)) return null;
  const address = parseIpv4(addr);
  const prefix = Number(prefixText);
  if (address === null || prefix > 32) return null;
  const size = 2 ** (32 - prefix);
  const network = Math.floor(address / size) * size;
  return { address, prefix, network, broadcast: network + size - 1 };
}

/** `10.0.0.0/24`: the subnet's canonical name. */
export function subnetKey(cidr: Pick<Ipv4Cidr, 'network' | 'prefix'>): string {
  return `${formatIpv4(cidr.network)}/${cidr.prefix}`;
}

/** Addresses guests can use: all but the network and broadcast addresses (except in /31 and /32). */
export function usableRange(cidr: Pick<Ipv4Cidr, 'network' | 'broadcast' | 'prefix'>): [number, number] {
  return cidr.prefix >= 31 ? [cidr.network, cidr.broadcast] : [cidr.network + 1, cidr.broadcast - 1];
}

export function contains(cidr: Pick<Ipv4Cidr, 'network' | 'broadcast'>, address: number): boolean {
  return address >= cidr.network && address <= cidr.broadcast;
}

import { parseOptions } from '../hosts/network/guest-config.js';
import type { ProxmoxParams } from '../hosts/proxmox-client.js';
import type { CreateVm, UpdateVm } from './vms.schemas.js';

/**
 * Translating between a QEMU VM's Proxmox config (`/nodes/{node}/qemu/{vmid}/config`,
 * whose values are comma-separated `key=value` strings) and virtman's mirror
 * of it, and building the parameters virtman sends to create or change one.
 *
 * Every value virtman puts into an option string is validated by
 * vms.schemas.ts to contain no `,` or `=`, so a value can't add options.
 */

/** One NIC of a VM, as virtman mirrors it. */
export interface VmNic {
  /** `net0`, `net1`, … */
  id: string;
  /** `virtio`, `e1000`, … */
  model: string | null;
  mac: string | null;
  bridge: string | null;
  vlan: number | null;
  firewall: boolean;
  /** From cloud-init `ipconfigN`: a static CIDR, or null. */
  ipv4: string | null;
  gateway: string | null;
  dhcp: boolean;
}

/** What virtman keeps of a VM's config. */
export interface VmConfigSummary {
  name: string;
  cores: number;
  sockets: number;
  memoryMib: number;
  /** The boot disk: `scsi0`, `virtio0`, … or null if the VM has none. */
  bootDisk: string | null;
  /** The boot disk's storage, `local-lvm`. */
  storage: string | null;
  diskMib: number;
  kvm: boolean;
  ostype: string | null;
  onboot: boolean;
  agent: boolean;
  /** The ISO in the CD drive (`local:iso/debian.iso`), or null when empty or none. */
  iso: string | null;
  /** The VM has a cloud-init drive, so `ipconfigN` takes effect. */
  cloudInit: boolean;
  nics: VmNic[];
  description: string | null;
}

export const QEMU_NIC_MODELS = ['virtio', 'e1000', 'e1000e', 'rtl8139', 'vmxnet3', 'ne2k_pci', 'ne2k_isa', 'pcnet', 'i82551', 'i82557b', 'i82559er'];

const DISK_KEY = /^(scsi|virtio|sata|ide)\d+$/;

/** A config value as text: Proxmox sends strings and numbers here. */
const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');
const int = (value: unknown, fallback: number) => {
  const n = Number.parseInt(text(value), 10);
  return Number.isFinite(n) ? n : fallback;
};
/** Proxmox flags: `1`/`0`, or an option string whose first item or `enabled=` says so. */
const flag = (value: unknown, fallback: boolean): boolean => {
  const t = text(value);
  if (!t) return fallback;
  if (t === '1') return true;
  if (t === '0') return false;
  const options = parseOptions(t);
  if (options.has('enabled')) return options.get('enabled') === '1';
  return options.has('1');
};

/** `32G`, `512M`, `1T`, `1024K` → MiB. */
export function sizeToMib(size: string | undefined): number {
  const match = /^(\d+(?:\.\d+)?)([KMGT]?)$/i.exec(size ?? '');
  if (!match) return 0;
  const n = Number(match[1]);
  const unit = match[2].toUpperCase();
  const factor = unit === 'K' ? 1 / 1024 : unit === 'G' ? 1024 : unit === 'T' ? 1024 * 1024 : unit === 'M' ? 1 : 1 / (1024 * 1024);
  return Math.round(n * factor);
}

const isCdrom = (value: string) => parseOptions(value).get('media') === 'cdrom';
const isCloudInit = (value: string) => /(^|[:/])[^,]*cloudinit/.test(value.split(',')[0]);

/** The disk the VM boots from: the first disk in `boot: order=…`, else the legacy `bootdisk`, else the first disk. */
export function bootDiskOf(config: Record<string, unknown>): string | null {
  const disks = Object.keys(config)
    .filter((k) => DISK_KEY.test(k))
    .filter((k) => !isCdrom(text(config[k])) && !isCloudInit(text(config[k])));
  const order = parseOptions(text(config.boot)).get('order');
  const fromOrder = order?.split(';').find((k) => disks.includes(k));
  if (fromOrder) return fromOrder;
  const legacy = text(config.bootdisk);
  if (legacy && disks.includes(legacy)) return legacy;
  const rank = (k: string) => ['scsi', 'virtio', 'sata', 'ide'].indexOf(k.replace(/\d+$/, '')) * 100 + Number(k.replace(/^\D+/, ''));
  return disks.sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

/** The netN keys of a config, in order. */
function netKeys(config: Record<string, unknown>): string[] {
  return Object.keys(config)
    .filter((k) => /^net\d+$/.test(k))
    .sort((a, b) => Number(a.slice(3)) - Number(b.slice(3)));
}

export function parseNics(config: Record<string, unknown>): VmNic[] {
  return netKeys(config).map((id) => {
    const net = parseOptions(text(config[id]));
    const model = QEMU_NIC_MODELS.find((m) => net.has(m)) ?? null;
    const ip = parseOptions(text(config[`ipconfig${id.slice(3)}`]));
    const address = ip.get('ip');
    const tag = net.get('tag');
    return {
      id,
      model,
      mac: model ? net.get(model)!.toUpperCase() || null : null,
      bridge: net.get('bridge') ?? null,
      vlan: tag && /^\d+$/.test(tag) ? Number(tag) : null,
      firewall: net.get('firewall') === '1',
      ipv4: address && address !== 'dhcp' ? address : null,
      gateway: ip.get('gw') ?? null,
      dhcp: address === 'dhcp',
    };
  });
}

/** The CD drive's ISO: the first `media=cdrom` drive holding one. */
function isoOf(config: Record<string, unknown>): string | null {
  for (const [key, value] of Object.entries(config)) {
    if (!DISK_KEY.test(key) || !isCdrom(text(value)) || isCloudInit(text(value))) continue;
    const volume = text(value).split(',')[0];
    if (volume && volume !== 'none' && volume !== 'cdrom') return volume;
  }
  return null;
}

/** virtman's summary of a VM's config. `listedMaxDiskBytes` is the list's `maxdisk`, used when no disk size is in the config. */
export function summarizeConfig(config: Record<string, unknown>, fallback: { name?: string; maxdisk?: number } = {}): VmConfigSummary {
  const bootDisk = bootDiskOf(config);
  const disk = bootDisk ? text(config[bootDisk]) : '';
  const volume = disk.split(',')[0];
  const description = text(config.description).trim();
  return {
    name: text(config.name) || fallback.name || '',
    cores: int(config.cores, 1),
    sockets: int(config.sockets, 1),
    memoryMib: int(config.memory, 512),
    bootDisk,
    storage: volume.includes(':') ? volume.split(':')[0] : null,
    diskMib: disk ? sizeToMib(parseOptions(disk).get('size')) : Math.round((fallback.maxdisk ?? 0) / 1024 / 1024),
    kvm: flag(config.kvm, true),
    ostype: text(config.ostype) || null,
    onboot: flag(config.onboot, false),
    agent: flag(config.agent, false),
    iso: isoOf(config),
    cloudInit: Object.entries(config).some(([k, v]) => DISK_KEY.test(k) && isCloudInit(text(v))),
    nics: parseNics(config),
    description: description || null,
  };
}

/** Rebuilds an option string, keeping the order and every option not changed. */
function setOptions(value: string, changes: Record<string, string | null>): string {
  const options = parseOptions(value);
  for (const [key, to] of Object.entries(changes)) {
    if (to === null) options.delete(key);
    else options.set(key, to);
  }
  return [...options].map(([k, v]) => (v === '' ? k : `${k}=${v}`)).join(',');
}

function ipconfig(ip: { ipMode: 'none' | 'dhcp' | 'static'; ipv4?: string | null; gateway?: string | null }): string | null {
  if (ip.ipMode === 'none') return null;
  if (ip.ipMode === 'dhcp') return 'ip=dhcp';
  return `ip=${ip.ipv4}${ip.gateway ? `,gw=${ip.gateway}` : ''}`;
}

/**
 * POST /nodes/{node}/qemu for a new VM: one disk, one NIC, optionally an ISO
 * and a cloud-init drive. `start` isn't passed: VmsService starts it itself,
 * so a failed start doesn't look like a failed create.
 */
export function createParams(body: CreateVm, vmid: number): ProxmoxParams {
  const ip = ipconfig(body);
  const net = setOptions('virtio', { bridge: body.bridge, ...(body.vlan ? { tag: String(body.vlan) } : {}), firewall: '1' });
  return {
    vmid,
    name: body.name,
    cores: body.cores,
    sockets: body.sockets,
    memory: body.memoryMib,
    ostype: body.ostype,
    kvm: body.kvm,
    onboot: body.onboot,
    agent: body.agent ? 'enabled=1' : undefined,
    scsihw: 'virtio-scsi-single',
    scsi0: `${body.storage}:${body.diskGib},iothread=1`,
    ide2: body.iso ? `${body.iso},media=cdrom` : undefined,
    ide0: ip ? `${body.storage}:cloudinit` : undefined,
    ipconfig0: ip ?? undefined,
    net0: net,
    boot: `order=${['scsi0', body.iso ? 'ide2' : null, 'net0'].filter(Boolean).join(';')}`,
    description: body.description ?? undefined,
  };
}

/**
 * PUT /nodes/{node}/qemu/{vmid}/config for an edit: only what changed,
 * with removals in `delete`. The disk is resized separately (grow only).
 */
export function updateParams(config: Record<string, unknown>, body: UpdateVm): ProxmoxParams {
  const params: ProxmoxParams = {};
  const remove: string[] = [];
  const current = summarizeConfig(config);

  if (body.name !== undefined && body.name !== current.name) params.name = body.name;
  if (body.cores !== undefined && body.cores !== current.cores) params.cores = body.cores;
  if (body.sockets !== undefined && body.sockets !== current.sockets) params.sockets = body.sockets;
  if (body.memoryMib !== undefined && body.memoryMib !== current.memoryMib) params.memory = body.memoryMib;
  if (body.ostype !== undefined && body.ostype !== current.ostype) params.ostype = body.ostype;
  if (body.kvm !== undefined && body.kvm !== current.kvm) params.kvm = body.kvm;
  if (body.onboot !== undefined && body.onboot !== current.onboot) params.onboot = body.onboot;
  if (body.agent !== undefined && body.agent !== current.agent) params.agent = body.agent ? 'enabled=1' : 'enabled=0';
  if (body.description !== undefined && (body.description ?? null) !== current.description) {
    if (body.description) params.description = body.description;
    else remove.push('description');
  }

  if (body.bridge !== undefined || body.vlan !== undefined) {
    const net0 = text(config.net0);
    const nic = current.nics.find((n) => n.id === 'net0');
    const bridge = body.bridge ?? nic?.bridge ?? null;
    const vlan = body.vlan !== undefined ? body.vlan : (nic?.vlan ?? null);
    if (!bridge) throw new Error('A bridge is needed for net0');
    if (!nic || bridge !== nic.bridge || vlan !== nic.vlan) {
      params.net0 = setOptions(net0 || 'virtio', { bridge, tag: vlan ? String(vlan) : null });
    }
  }

  if (body.ipMode !== undefined) {
    const next = ipconfig({ ipMode: body.ipMode, ipv4: body.ipv4, gateway: body.gateway });
    const before = text(config.ipconfig0) || null;
    if (next !== before) {
      if (next) params.ipconfig0 = next;
      else remove.push('ipconfig0');
    }
  }

  if (body.iso !== undefined && body.iso !== current.iso) {
    const drive =
      Object.keys(config).find((k) => DISK_KEY.test(k) && isCdrom(text(config[k])) && !isCloudInit(text(config[k]))) ??
      (config.ide2 === undefined ? 'ide2' : freeIdeSlot(config));
    if (!drive) throw new Error('No free IDE slot for a CD drive');
    params[drive] = body.iso ? `${body.iso},media=cdrom` : 'none,media=cdrom';
  }

  if (remove.length) params.delete = remove.join(',');
  return params;
}

/** The first free IDE slot for a new cloud-init drive, or null when all four are taken. */
export function freeIdeSlot(config: Record<string, unknown>): string | null {
  return ['ide0', 'ide1', 'ide2', 'ide3'].find((k) => config[k] === undefined) ?? null;
}

/** What a VM cloned from a cloud-init template is made into. */
export interface CloneSpec {
  name: string;
  cores: number;
  memoryMib: number;
  /** The boot disk grows to this if the template's is smaller. */
  diskGib: number;
  /** cloud-init: the user, and its password and/or SSH keys (one per line). */
  ciuser: string;
  password: string | null;
  sshKeys: string | null;
  /** One NIC per address, the first with the gateway. */
  nics: { bridge: string; vlan: number | null; ipv4: string; gateway: string | null }[];
  description: string | null;
}

/**
 * POST /nodes/{node}/qemu/{vmid}/config for a fresh clone: its name, size,
 * cloud-init user and one NIC per address (the template's own NICs are
 * replaced, so clones never share a MAC), and a cloud-init drive when the
 * template has none.
 */
export function cloneConfigParams(config: Record<string, unknown>, spec: CloneSpec, cloudInitStorage: string | null): ProxmoxParams {
  const params: ProxmoxParams = {
    name: spec.name,
    cores: spec.cores,
    sockets: 1,
    memory: spec.memoryMib,
    onboot: 1,
    ciuser: spec.ciuser,
    cipassword: spec.password ?? undefined,
    // Proxmox wants the keys URL-encoded inside the (also encoded) form value.
    sshkeys: spec.sshKeys ? encodeURIComponent(spec.sshKeys) : undefined,
    description: spec.description ?? undefined,
  };
  const remove: string[] = [];
  const existing = netKeys(config);
  spec.nics.forEach((nic, i) => {
    params[`net${i}`] = setOptions('virtio', { bridge: nic.bridge, firewall: '1', ...(nic.vlan ? { tag: String(nic.vlan) } : {}) });
    params[`ipconfig${i}`] = `ip=${nic.ipv4}${nic.gateway ? `,gw=${nic.gateway}` : ''}`;
  });
  for (const key of existing) {
    const n = Number(key.slice(3));
    if (n >= spec.nics.length) remove.push(key, ...(config[`ipconfig${n}`] !== undefined ? [`ipconfig${n}`] : []));
  }
  if (!summarizeConfig(config).cloudInit) {
    const slot = freeIdeSlot(config);
    if (!slot || !cloudInitStorage) throw new Error("The template has no cloud-init drive and there's no free IDE slot or storage for one");
    params[slot] = `${cloudInitStorage}:cloudinit`;
  }
  if (remove.length) params.delete = remove.join(',');
  return params;
}

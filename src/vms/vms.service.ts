import { randomUUID } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, type Repository, type SelectQueryBuilder } from 'typeorm';
import { KeyedMutex } from '../common/keyed-mutex.js';
import { containsPattern, mapPage, paginate, type Page } from '../common/list-query.js';
import type { LogListQuery } from '../common/log-list-query.js';
import { mapLimit } from '../common/map-limit.js';
import { isUniqueViolation } from '../database/errors.js';
import { Host } from '../hosts/host.entity.js';
import { HostsService, type HostView } from '../hosts/hosts.service.js';
import { ProbeError, ProxmoxClient, type ProxmoxParams, type ProxmoxTarget } from '../hosts/proxmox-client.js';
import { User } from '../users/user.entity.js';
import { diff } from '../users/user-log.service.js';
import { cloneConfigParams, createParams, freeIdeSlot, summarizeConfig, updateParams, type CloneSpec, type VmConfigSummary, type VmNic } from './vm-config.js';
import { VmLogService, type VmChangeSource, type VmLogEvent } from './vm-log.service.js';
import { VmSync } from './vm-sync.entity.js';
import { Vm } from './vm.entity.js';
import type { CreateVm, OwnedVmListQuery, PowerAction, UpdateVm, VmListQuery } from './vms.schemas.js';

/** A VM as the admin area sees it: the mirror row with its host's name and its owner. */
export interface VmView {
  id: string;
  hostId: string;
  hostName: string;
  /** Null: nobody has been given it yet. */
  ownerId: string | null;
  ownerEmail: string | null;
  vmid: number;
  name: string;
  status: string;
  template: boolean;
  cores: number;
  sockets: number;
  memoryMib: number;
  bootDisk: string | null;
  storage: string | null;
  diskMib: number;
  kvm: boolean;
  ostype: string | null;
  onboot: boolean;
  agent: boolean;
  iso: string | null;
  cloudInit: boolean;
  nics: VmNic[];
  description: string | null;
  uptime: number;
  cpuUsage: number;
  memoryUsedMib: number;
  /** Set while billing has it locked (unpaid or cancelled): stopped, and its owner can't start it. */
  suspendedAt: Date | null;
  suspendReason: string | null;
  lastSyncedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * A VM as its owner sees it in the client area: no host, owner or admin notes
 * (the description), only the machine itself.
 */
export type OwnedVmView = Omit<VmView, 'hostId' | 'hostName' | 'ownerId' | 'ownerEmail' | 'description'>;

/** What one host's sync found. */
export interface SyncResult {
  hostId: string;
  hostName: string;
  ok: boolean;
  error: string | null;
  syncedAt: Date;
  total: number;
  added: number;
  removed: number;
  changed: number;
}

export interface SyncStatus {
  hostId: string;
  hostName: string;
  enabled: boolean;
  syncedAt: Date | null;
  ok: boolean | null;
  error: string | null;
}

/** What the create form offers for a host: storages for disks, ISOs, bridges, and the next free VMID. */
export interface VmOptions {
  node: string;
  nextVmid: number;
  storages: { storage: string; type: string; total: number; avail: number }[];
  isos: { volid: string; size: number }[];
  bridges: { name: string; cidr: string | null; comments: string | null; vlanAware: boolean }[];
}

/** One QEMU VM in GET /nodes/{node}/qemu or …/status/current. */
interface ListedVm {
  vmid: number | string;
  name?: string;
  status?: string;
  template?: number | string;
  uptime?: number;
  cpu?: number;
  mem?: number;
  maxdisk?: number;
}

/** The mirror fields that come from the VM's config, compared to find what changed. */
const CONFIG_FIELDS = [
  'name', 'template', 'cores', 'sockets', 'memoryMib', 'bootDisk', 'storage', 'diskMib', 'kvm',
  'ostype', 'onboot', 'agent', 'iso', 'cloudInit', 'nics', 'description',
] as const;

const SORT_COLUMNS = {
  name: 'vm.name',
  vmid: 'vm.vmid',
  status: 'vm.status',
  memoryMib: 'vm.memoryMib',
  host: 'host.name',
  owner: 'owner.email',
  updatedAt: 'vm.updatedAt',
} as const;

/** VMs read at once while syncing: quick, without loading the node. */
const CONCURRENCY = 4;
/** How long a change or a power action is waited for before answering. */
const ACTION_WAIT_MS = 60_000;
/** Shutdown and reboot depend on the guest answering ACPI, which it may never do. */
const GUEST_WAIT_MS = 30_000;
const CREATE_WAIT_MS = 180_000;
/** A full clone copies the template's disks: it can take a while. */
const CLONE_WAIT_MS = 30 * 60_000;

const POWER_EVENTS: Record<PowerAction, VmLogEvent> = {
  start: 'started',
  shutdown: 'shutdown',
  stop: 'stopped',
  reboot: 'rebooted',
};

type Connection = { host: HostView; target: ProxmoxTarget; node: string };

/**
 * QEMU VMs on the hosts: the one implementation behind the admin API and the
 * background sync. Proxmox is the source of truth and `vms` is virtman's
 * mirror of it, refreshed by syncs and after each change virtman makes.
 * Every change, and every difference a sync finds, goes to log_vms.
 */
@Injectable()
export class VmsService {
  private readonly logger = new Logger(VmsService.name);
  /** Syncs in flight per host, so two never overlap: a second caller gets the first's result. */
  private readonly syncing = new Map<string, Promise<SyncResult>>();
  /**
   * Per VM id: power actions, suspending and unsuspending run one at a time,
   * so an owner's start can't slip in between a suspension and its stop.
   */
  private readonly vmLocks = new KeyedMutex();

  constructor(
    @InjectRepository(Vm) private readonly vms: Repository<Vm>,
    @InjectRepository(VmSync) private readonly syncs: Repository<VmSync>,
    @InjectRepository(Host) private readonly hostRows: Repository<Host>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly hosts: HostsService,
    private readonly proxmox: ProxmoxClient,
    private readonly log: VmLogService,
  ) {}

  // ------------------------------------------------------------------ reading

  /** Every VM (the admin area). Search matches the name, the VMID and the owner's email. */
  async list(query: VmListQuery): Promise<Page<VmView>> {
    const qb = this.vms.createQueryBuilder('vm').innerJoinAndSelect('vm.host', 'host').leftJoinAndSelect('vm.owner', 'owner');
    if (query.hostId) qb.andWhere('vm.hostId = :hostId', { hostId: query.hostId });
    if (query.ownerId === 'none') qb.andWhere('vm.ownerId IS NULL');
    else if (query.ownerId) qb.andWhere('vm.ownerId = :ownerId', { ownerId: query.ownerId });
    if (query.search) {
      const vmid = /^\d+$/.test(query.search) ? Number(query.search) : -1;
      qb.andWhere("(vm.name LIKE :search ESCAPE '!' OR vm.vmid = :vmid OR owner.email LIKE :search ESCAPE '!')", {
        search: containsPattern(query.search),
        vmid,
      });
    }
    filterStatus(qb, query.status);
    const page = await paginate(qb, query, SORT_COLUMNS, 'vm.id');
    return mapPage(page, toView);
  }

  async get(id: string): Promise<VmView> {
    const vm = await this.vms.findOne({ where: { id }, relations: { host: true, owner: true } });
    if (!vm) throw new NotFoundException('VM not found');
    return toView(vm);
  }

  /** The VMs `userId` owns (the client area). Search matches the name and the VMID. */
  async listOwned(userId: string, query: OwnedVmListQuery): Promise<Page<OwnedVmView>> {
    const qb = this.vms.createQueryBuilder('vm').where('vm.ownerId = :userId', { userId });
    if (query.search) {
      const vmid = /^\d+$/.test(query.search) ? Number(query.search) : -1;
      qb.andWhere("(vm.name LIKE :search ESCAPE '!' OR vm.vmid = :vmid)", { search: containsPattern(query.search), vmid });
    }
    filterStatus(qb, query.status);
    const { host: _h, owner: _o, ...columns } = SORT_COLUMNS;
    const page = await paginate(qb, query, columns, 'vm.id');
    return mapPage(page, toOwnedView);
  }

  /**
   * One of `userId`'s VMs. Someone else's VM is a 404, the same as one that
   * doesn't exist, so ids can't be probed.
   */
  async getOwned(userId: string, id: string): Promise<OwnedVmView> {
    return toOwnedView(await this.requireOwned(userId, id));
  }

  /** Power actions on one of `userId`'s VMs, from the client area. */
  async powerOwned(userId: string, id: string, action: PowerAction, source: VmChangeSource): Promise<{ vm: OwnedVmView; done: boolean }> {
    await this.requireOwned(userId, id);
    return this.vmLocks.run(id, async () => {
      // Checked inside the lock: a suspension can't land between this check and the action.
      const current = await this.vms.findOne({ where: { id, ownerId: userId }, select: { id: true, suspendedAt: true, suspendReason: true } });
      if (!current) throw new NotFoundException('VM not found');
      if (current.suspendedAt && (action === 'start' || action === 'reboot')) {
        throw new ConflictException({
          message: current.suspendReason === 'cancelled'
            ? "This machine's subscription has ended, so it can't be started"
            : "This machine is suspended for an unpaid invoice: pay it from Billing and it'll be restored",
          code: 'suspended',
        });
      }
      const { vm, done } = await this.powerUnlocked(id, action, source);
      return { vm: toOwnedView(vm), done };
    });
  }

  private async requireOwned(userId: string, id: string): Promise<VmView> {
    const vm = await this.vms.findOne({ where: { id, ownerId: userId }, relations: { host: true, owner: true } });
    if (!vm) throw new NotFoundException('VM not found');
    return toView(vm);
  }

  /** log_vms for one VM; works after deletion too, since the log keeps no foreign key. */
  history(id: string, query: LogListQuery) {
    return this.log.list(id, query);
  }

  /** Each host's last VM sync (null when never synced). */
  async syncStatus(hostId?: string): Promise<SyncStatus[]> {
    const hosts = await this.hostRows.find({ where: hostId ? { id: hostId } : {}, order: { name: 'ASC' } });
    if (hostId && !hosts.length) throw new NotFoundException('Host not found');
    const rows = await this.syncs.findBy({ hostId: In(hosts.map((h) => h.id)) });
    const byHost = new Map(rows.map((r) => [r.hostId, r]));
    return hosts.map((h) => {
      const s = byHost.get(h.id);
      return { hostId: h.id, hostName: h.name, enabled: h.enabled, syncedAt: s?.syncedAt ?? null, ok: s?.ok ?? null, error: s?.error ?? null };
    });
  }

  /** What the create form needs from a host. */
  async options(hostId: string): Promise<VmOptions> {
    const conn = await this.connect(hostId);
    const get = <T>(path: string) => this.proxmox.get<T>(conn.target, path);
    const base = nodePath(conn.node);
    type Storage = { storage: string; type: string; content?: string; total?: number; avail?: number; active?: number; enabled?: number };
    type Iface = { iface: string; type: string; cidr?: string; comments?: string; bridge_vlan_aware?: number };
    try {
      const [nextid, storages, network] = await Promise.all([
        get<string | number>('/cluster/nextid'),
        get<Storage[]>(`${base}/storage`),
        get<Iface[]>(`${base}/network`),
      ]);
      const usable = storages.filter((s) => s.active !== 0 && s.enabled !== 0);
      const has = (s: Storage, content: string) => (s.content ?? '').split(',').includes(content);
      const isoLists = await mapLimit(usable.filter((s) => has(s, 'iso')), CONCURRENCY, (s) =>
        get<{ volid: string; size?: number }[]>(`${base}/storage/${encodeURIComponent(s.storage)}/content?content=iso`).catch(() => []),
      );
      return {
        node: conn.node,
        nextVmid: Number(nextid),
        storages: usable
          .filter((s) => has(s, 'images'))
          .map((s) => ({ storage: s.storage, type: s.type, total: s.total ?? 0, avail: s.avail ?? 0 })),
        isos: isoLists
          .flat()
          .map((i) => ({ volid: i.volid, size: i.size ?? 0 }))
          .sort((a, b) => a.volid.localeCompare(b.volid)),
        bridges: network
          .filter((i) => i.type === 'bridge' || i.type === 'OVSBridge')
          .map((i) => ({ name: i.iface, cidr: i.cidr ?? null, comments: i.comments?.trim() || null, vlanAware: !!i.bridge_vlan_aware }))
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
      };
    } catch (error) {
      throw proxmoxError(error, "Couldn't read the host's storage and network");
    }
  }

  // ------------------------------------------------------------------ syncing

  /** Syncs every enabled host, one after another. A host that fails doesn't stop the others. */
  async syncAll(source: VmChangeSource): Promise<SyncResult[]> {
    const hosts = await this.hostRows.find({ where: { enabled: true }, order: { name: 'ASC' } });
    const results: SyncResult[] = [];
    for (const host of hosts) results.push(await this.syncHost(host.id, source));
    return results;
  }

  /**
   * Re-reads a host's VMs from Proxmox into the mirror: new VMs are added
   * (`discovered`), gone ones removed (`vanished`), and differences logged
   * (`changed-externally`). Never throws for Proxmox problems: they're in the result.
   */
  syncHost(hostId: string, source: VmChangeSource): Promise<SyncResult> {
    const running = this.syncing.get(hostId);
    if (running) return running;
    const sync = this.runSync(hostId, source).finally(() => this.syncing.delete(hostId));
    this.syncing.set(hostId, sync);
    return sync;
  }

  private async runSync(hostId: string, source: VmChangeSource): Promise<SyncResult> {
    const host = await this.hosts.get(hostId);
    const result: SyncResult = { hostId, hostName: host.name, ok: true, error: null, syncedAt: new Date(), total: 0, added: 0, removed: 0, changed: 0 };
    try {
      if (!host.enabled) throw new BadRequestException(`${host.name} is disabled: enable it to sync its VMs`);
      const conn = await this.hosts.connection(hostId);
      const base = `${nodePath(conn.node)}/qemu`;
      const listed = await this.proxmox.get<ListedVm[]>(conn.target, base);
      const configs = await mapLimit(listed, CONCURRENCY, async (l) => {
        try {
          return await this.proxmox.get<Record<string, unknown>>(conn.target, `${base}/${Number(l.vmid)}/config`);
        } catch (error) {
          if (!(error instanceof ProbeError)) throw error;
          // A VM deleted between the list and here, or one being created: skip it this time.
          return null;
        }
      });

      const existing = new Map((await this.vms.findBy({ hostId })).map((v) => [v.vmid, v]));
      const seen = new Set<number>();
      const now = new Date();
      for (const [i, l] of listed.entries()) {
        const vmid = Number(l.vmid);
        seen.add(vmid);
        const config = configs[i];
        const before = existing.get(vmid);
        if (!config) continue;
        const fields = mirrorFields(summarizeConfig(config, { name: l.name, maxdisk: l.maxdisk }), l);
        if (!before) {
          const vm = await this.insertOrUpdate({ id: randomUUID(), hostId, ownerId: null, vmid, ...fields, suspendedAt: null, suspendReason: null, lastSyncedAt: now, createdAt: now, updatedAt: now });
          result.added++;
          await this.log.record({ event: 'discovered', vm, hostName: host.name, source, details: logSummary(vm) });
          continue;
        }
        const changes = diff(pickCompared(before), pickCompared(fields));
        await this.vms.update({ id: before.id }, { ...fields, lastSyncedAt: now, ...(Object.keys(changes).length ? { updatedAt: now } : {}) });
        if (Object.keys(changes).length) {
          result.changed++;
          await this.log.record({ event: 'changed-externally', vm: { id: before.id, vmid, hostId, name: fields.name }, hostName: host.name, source, details: changes });
        }
      }
      for (const vm of existing.values()) {
        if (seen.has(vm.vmid)) continue;
        await this.vms.delete({ id: vm.id });
        result.removed++;
        await this.log.record({ event: 'vanished', vm, hostName: host.name, source, details: logSummary(vm) });
      }
      result.total = seen.size;
    } catch (error) {
      result.ok = false;
      result.error = describe(error);
      this.logger.warn(`VM sync of ${host.name} failed: ${result.error}`);
    }
    await this.syncs.upsert(
      { hostId, syncedAt: result.syncedAt, ok: result.ok, error: result.error?.slice(0, 500) ?? null },
      ['hostId'],
    );
    return result;
  }

  // ------------------------------------------------------------------ changes

  /** Makes a VM on the host. With `start`, starts it after; a failed start doesn't undo the create. */
  async create(body: CreateVm, source: VmChangeSource): Promise<{ vm: VmView; startError: string | null }> {
    // Checked first: nothing is made on the node for an owner who doesn't exist.
    const owner = await this.requireUser(body.ownerId);
    const conn = await this.connect(body.hostId);
    const base = `${nodePath(conn.node)}/qemu`;
    let vmid: number;
    try {
      vmid = body.vmid ?? Number(await this.proxmox.get<string | number>(conn.target, '/cluster/nextid'));
      const upid = await this.proxmox.post<string>(conn.target, base, createParams(body, vmid));
      await this.proxmox.waitForTask(conn.target, conn.node, upid, CREATE_WAIT_MS);
    } catch (error) {
      throw proxmoxError(error, "Proxmox couldn't create the VM");
    }

    const vm = await this.refresh(conn, vmid);
    await this.vms.update({ id: vm.id }, { ownerId: owner.id });
    await this.log.record({ event: 'created', vm, hostName: conn.host.name, source, details: { ...logSummary(vm), owner: owner.email, ownerId: owner.id } });

    let startError: string | null = null;
    if (body.start) {
      try {
        await this.power(vm.id, 'start', source);
      } catch (error) {
        startError = describe(error);
      }
    }
    return { vm: await this.get(vm.id), startError };
  }

  /**
   * Changes a VM's config (and grows its boot disk). On a running VM some
   * changes only apply after a restart: those are in `pending`.
   */
  async update(id: string, body: UpdateVm, source: VmChangeSource): Promise<{ vm: VmView; pending: string[] }> {
    const before = await this.get(id);
    const conn = await this.connect(before.hostId);
    const path = `${nodePath(conn.node)}/qemu/${before.vmid}`;

    if (body.diskGib !== undefined && body.diskGib * 1024 < before.diskMib) {
      throw new BadRequestException(`Disks can only grow: it's ${formatGib(before.diskMib)} GiB now`);
    }
    if (body.diskGib !== undefined && !before.bootDisk) {
      throw new BadRequestException('This VM has no disk to resize');
    }

    let pending: string[] = [];
    try {
      const config = await this.proxmox.get<Record<string, unknown>>(conn.target, `${path}/config`);
      const params: ProxmoxParams = updateParams(config, body);
      // cloud-init only works with its drive: add one when an address is set without it.
      if (body.ipMode && body.ipMode !== 'none' && !summarizeConfig(config).cloudInit) {
        const slot = freeIdeSlot(config);
        const storage = before.storage;
        if (!slot || !storage) throw new BadRequestException("There's no free IDE slot or disk storage for a cloud-init drive");
        params[slot] = `${storage}:cloudinit`;
      }
      if (Object.keys(params).length) {
        // POST: the asynchronous form, which also allocates storage (the cloud-init drive).
        const upid = await this.proxmox.post<string | null>(conn.target, `${path}/config`, params);
        if (typeof upid === 'string' && upid.startsWith('UPID:')) await this.proxmox.waitForTask(conn.target, conn.node, upid, ACTION_WAIT_MS);
      }
      if (body.diskGib !== undefined && body.diskGib * 1024 > before.diskMib) {
        const upid = await this.proxmox.put<string | null>(conn.target, `${path}/resize`, { disk: before.bootDisk!, size: `${body.diskGib}G` });
        if (typeof upid === 'string' && upid.startsWith('UPID:')) await this.proxmox.waitForTask(conn.target, conn.node, upid, ACTION_WAIT_MS);
      }
      if (before.status === 'running') {
        type Pending = { key: string; pending?: unknown; delete?: number };
        const rows = await this.proxmox.get<Pending[]>(conn.target, `${path}/pending`);
        pending = rows.filter((r) => r.pending !== undefined || r.delete).map((r) => r.key);
      }
    } catch (error) {
      throw proxmoxError(error, "Proxmox couldn't change the VM");
    }

    const after = await this.refresh(conn, before.vmid);
    const { status: _s, ...rest } = diff(pickCompared(before), pickCompared(after));
    if (Object.keys(rest).length) {
      await this.log.record({ event: 'updated', vm: after, hostName: conn.host.name, source, details: pending.length ? { ...rest, pending } : rest });
    }
    return { vm: await this.get(id), pending };
  }

  /**
   * Start, shut down (ACPI, the guest's own shutdown), stop (power off) or reboot.
   * Waits up to a minute; `done: false` means Proxmox is still working on it.
   */
  power(id: string, action: PowerAction, source: VmChangeSource): Promise<{ vm: VmView; done: boolean }> {
    return this.vmLocks.run(id, () => this.powerUnlocked(id, action, source));
  }

  private async powerUnlocked(id: string, action: PowerAction, source: VmChangeSource): Promise<{ vm: VmView; done: boolean }> {
    const vm = await this.get(id);
    const conn = await this.connect(vm.hostId, source);
    const path = `${nodePath(conn.node)}/qemu/${vm.vmid}/status/${action}`;
    let done: boolean;
    try {
      const upid = await this.proxmox.post<string>(conn.target, path);
      done = (await this.proxmox.waitForTask(conn.target, conn.node, upid, action === 'shutdown' || action === 'reboot' ? GUEST_WAIT_MS : ACTION_WAIT_MS)).done;
    } catch (error) {
      const failure = proxmoxError(error, `Couldn't ${action === 'shutdown' ? 'shut down' : action} the VM`);
      await this.log.record({ event: POWER_EVENTS[action], vm, hostName: conn.host.name, source, details: { ok: false, error: failure.message } });
      await this.refresh(conn, vm.vmid).catch(() => undefined);
      throw failure;
    }
    const after = await this.refresh(conn, vm.vmid);
    await this.log.record({ event: POWER_EVENTS[action], vm: after, hostName: conn.host.name, source, details: { ok: true, done, status: after.status } });
    return { vm: await this.get(id), done };
  }

  /** Destroys the VM on Proxmox with its disks (it must be stopped), and removes it from the mirror. */
  async delete(id: string, source: VmChangeSource): Promise<VmView> {
    const vm = await this.get(id);
    const conn = await this.connect(vm.hostId);
    const path = `${nodePath(conn.node)}/qemu/${vm.vmid}`;
    let alreadyGone = false;
    try {
      const status = await this.proxmox.get<ListedVm>(conn.target, `${path}/status/current`);
      if (status.status !== 'stopped') throw new ConflictException(`${vm.name} is ${status.status ?? 'not stopped'}: stop it first`);
      const upid = await this.proxmox.delete<string>(conn.target, path, { purge: 1, 'destroy-unreferenced-disks': 1 });
      const result = await this.proxmox.waitForTask(conn.target, conn.node, upid, CREATE_WAIT_MS);
      if (!result.done) throw new UnprocessableEntityException('Proxmox is still deleting the VM: sync again in a minute');
    } catch (error) {
      if (error instanceof ProbeError && /does not exist/i.test(error.message)) alreadyGone = true;
      else throw proxmoxError(error, "Proxmox couldn't delete the VM");
    }
    await this.vms.delete({ id });
    await this.log.record({ event: 'deleted', vm, hostName: conn.host.name, source, details: { ...logSummary(vm), ...(alreadyGone ? { alreadyGone } : {}) } });
    return vm;
  }

  /**
   * Gives the VM to a user, or takes it away (null). Only virtman's record
   * changes: nothing is sent to Proxmox. Logged as `assigned`.
   */
  async assignOwner(id: string, ownerId: string | null, source: VmChangeSource): Promise<VmView> {
    const before = await this.get(id);
    if (before.ownerId === ownerId) return before;
    const owner = ownerId ? await this.requireUser(ownerId) : null;
    await this.vms.update({ id }, { ownerId });
    await this.log.record({
      event: 'assigned',
      vm: before,
      hostName: before.hostName,
      source,
      details: { owner: { from: before.ownerEmail, to: owner?.email ?? null }, ownerId: { from: before.ownerId, to: ownerId } },
    });
    return this.get(id);
  }

  /**
   * Unassigns every VM a user owns, logging each: called before the user is
   * deleted (the foreign key would clear them anyway, but silently).
   */
  async releaseOwnedBy(user: { id: string; email: string }, source: VmChangeSource): Promise<number> {
    const owned = await this.vms.find({ where: { ownerId: user.id }, relations: { host: true } });
    if (!owned.length) return 0;
    await this.vms.update({ ownerId: user.id }, { ownerId: null });
    for (const vm of owned) {
      await this.log.record({
        event: 'assigned',
        vm,
        hostName: vm.host!.name,
        source,
        details: { owner: { from: user.email, to: null }, ownerId: { from: user.id, to: null }, reason: 'owner-deleted' },
      });
    }
    return owned.length;
  }

  // ------------------------------------------------------------------ billing

  /**
   * Makes a VM for `ownerId` by full-cloning a cloud-init template on the
   * host, then sets its name, size, cloud-init user and NICs, grows its disk
   * and starts it. If any step after the clone fails, the clone is destroyed
   * so a retry starts clean; the error is thrown.
   */
  async cloneFromTemplate(
    hostId: string,
    template: { vmid: number; storage: string | null },
    ownerId: string,
    spec: CloneSpec,
    source: VmChangeSource,
  ): Promise<VmView> {
    const owner = await this.requireUser(ownerId);
    const conn = await this.connect(hostId);
    const base = `${nodePath(conn.node)}/qemu`;
    let vmid = 0;
    try {
      // Two clones at once can be handed the same next id: the loser tries the next one.
      for (let attempt = 1; ; attempt++) {
        vmid = Number(await this.proxmox.get<string | number>(conn.target, '/cluster/nextid'));
        try {
          const upid = await this.proxmox.post<string>(conn.target, `${base}/${template.vmid}/clone`, {
            newid: vmid,
            name: spec.name,
            full: 1,
            storage: template.storage ?? undefined,
          });
          const result = await this.proxmox.waitForTask(conn.target, conn.node, upid, CLONE_WAIT_MS);
          if (!result.done) throw new UnprocessableEntityException(`Proxmox is still cloning VM ${vmid} after ${CLONE_WAIT_MS / 60_000} minutes`);
          break;
        } catch (error) {
          if (attempt < 3 && error instanceof ProbeError && /already exists/i.test(error.message)) continue;
          throw error;
        }
      }
    } catch (error) {
      throw proxmoxError(error, "Proxmox couldn't clone the template");
    }

    const path = `${base}/${vmid}`;
    try {
      const config = await this.proxmox.get<Record<string, unknown>>(conn.target, `${path}/config`);
      const summary = summarizeConfig(config);
      const upid = await this.proxmox.post<string | null>(conn.target, `${path}/config`, cloneConfigParams(config, spec, template.storage ?? summary.storage));
      if (typeof upid === 'string' && upid.startsWith('UPID:')) await this.proxmox.waitForTask(conn.target, conn.node, upid, ACTION_WAIT_MS);
      if (summary.bootDisk && spec.diskGib * 1024 > summary.diskMib) {
        const resize = await this.proxmox.put<string | null>(conn.target, `${path}/resize`, { disk: summary.bootDisk, size: `${spec.diskGib}G` });
        if (typeof resize === 'string' && resize.startsWith('UPID:')) await this.proxmox.waitForTask(conn.target, conn.node, resize, ACTION_WAIT_MS);
      }
      const start = await this.proxmox.post<string>(conn.target, `${path}/status/start`);
      await this.proxmox.waitForTask(conn.target, conn.node, start, ACTION_WAIT_MS);
    } catch (error) {
      await this.destroyQuietly(conn, vmid);
      throw proxmoxError(error, "Proxmox couldn't set up the new VM");
    }

    const vm = await this.refresh(conn, vmid);
    await this.vms.update({ id: vm.id }, { ownerId: owner.id });
    await this.log.record({
      event: 'created',
      vm,
      hostName: conn.host.name,
      source,
      details: { ...logSummary(vm), owner: owner.email, ownerId: owner.id, template: template.vmid },
    });
    return this.get(vm.id);
  }

  /**
   * Locks a VM for billing: marks it suspended (its owner can't start it)
   * and powers it off. Already suspended: only the reason is updated.
   */
  suspend(id: string, reason: 'unpaid' | 'cancelled', source: VmChangeSource): Promise<VmView> {
    return this.vmLocks.run(id, async () => {
      const before = await this.get(id);
      if (!before.suspendedAt || before.suspendReason !== reason) {
        await this.vms.update({ id }, { suspendedAt: before.suspendedAt ?? new Date(), suspendReason: reason });
        await this.log.record({ event: 'suspended', vm: before, hostName: before.hostName, source, details: { reason } });
      }
      if (before.status !== 'stopped') {
        // The mark is what matters: a stop that fails now is retried on the next pass.
        await this.powerUnlocked(id, 'stop', source).catch((error: unknown) => this.logger.warn(`Couldn't stop suspended VM ${before.name}: ${describe(error)}`));
      }
      return this.get(id);
    });
  }

  /** Lifts a billing suspension and starts the VM again. */
  unsuspend(id: string, source: VmChangeSource): Promise<VmView> {
    return this.vmLocks.run(id, async () => {
      const before = await this.get(id);
      if (!before.suspendedAt) return before;
      await this.vms.update({ id }, { suspendedAt: null, suspendReason: null });
      await this.log.record({ event: 'unsuspended', vm: before, hostName: before.hostName, source, details: { reason: before.suspendReason } });
      if (before.status !== 'running') {
        await this.powerUnlocked(id, 'start', source).catch((error: unknown) => this.logger.warn(`Couldn't start unsuspended VM ${before.name}: ${describe(error)}`));
      }
      return this.get(id);
    });
  }

  /** Powers a VM off if it's on, then destroys it (billing's termination). */
  destroy(id: string, source: VmChangeSource): Promise<VmView> {
    return this.vmLocks.run(id, async () => {
      const vm = await this.get(id);
      if (vm.status !== 'stopped') await this.powerUnlocked(id, 'stop', source);
      return this.delete(id, source);
    });
  }

  /** Best effort: stop and remove a half-made clone. */
  private async destroyQuietly(conn: Connection, vmid: number) {
    const path = `${nodePath(conn.node)}/qemu/${vmid}`;
    try {
      const status = await this.proxmox.get<ListedVm>(conn.target, `${path}/status/current`);
      if (status.status !== 'stopped') {
        await this.proxmox.waitForTask(conn.target, conn.node, await this.proxmox.post<string>(conn.target, `${path}/status/stop`), ACTION_WAIT_MS);
      }
      await this.proxmox.waitForTask(conn.target, conn.node, await this.proxmox.delete<string>(conn.target, path, { purge: 1, 'destroy-unreferenced-disks': 1 }), CREATE_WAIT_MS);
    } catch (error) {
      this.logger.error(`Couldn't remove half-made VM ${vmid} on ${conn.host.name}: remove it by hand (${describe(error)})`);
    }
  }

  /** Waits for log writes in flight. */
  flushLogs(): Promise<void> {
    return this.log.flush();
  }

  // ------------------------------------------------------------------ helpers

  /** The host's connection, refusing disabled hosts. */
  private async connect(hostId: string, source?: VmChangeSource): Promise<Connection> {
    const host = await this.hosts.get(hostId);
    if (!host.enabled) {
      // Owners aren't told about virtman's hosts.
      throw new BadRequestException(
        source?.via === 'client' ? "This VM can't be managed right now: try again later" : `${host.name} is disabled: enable it to manage its VMs`,
      );
    }
    return this.hosts.connection(hostId);
  }

  /** A user to own a VM: 422 when there's no such user. */
  private async requireUser(id: string): Promise<User> {
    const user = await this.users.findOneBy({ id });
    if (!user) throw new UnprocessableEntityException({ message: "That user doesn't exist", code: 'unknown-owner' });
    return user;
  }

  /** Reads one VM from Proxmox into the mirror, without logging: the caller logs what it did. */
  private async refresh(conn: Connection, vmid: number): Promise<Vm> {
    const path = `${nodePath(conn.node)}/qemu/${vmid}`;
    let status: ListedVm;
    let config: Record<string, unknown>;
    try {
      [status, config] = await Promise.all([
        this.proxmox.get<ListedVm>(conn.target, `${path}/status/current`),
        this.proxmox.get<Record<string, unknown>>(conn.target, `${path}/config`),
      ]);
    } catch (error) {
      throw proxmoxError(error, "Couldn't read the VM back from Proxmox");
    }
    const now = new Date();
    const fields = mirrorFields(summarizeConfig(config, { name: status.name, maxdisk: status.maxdisk }), status);
    const existing = await this.vms.findOneBy({ hostId: conn.host.id, vmid });
    if (existing) {
      await this.vms.update({ id: existing.id }, { ...fields, lastSyncedAt: now, updatedAt: now });
      return Object.assign(existing, fields, { lastSyncedAt: now, updatedAt: now });
    }
    return this.insertOrUpdate({ id: randomUUID(), hostId: conn.host.id, ownerId: null, vmid, ...fields, suspendedAt: null, suspendReason: null, lastSyncedAt: now, createdAt: now, updatedAt: now });
  }

  /** Inserts a mirror row; if a concurrent sync inserted it first, updates that one instead. */
  private async insertOrUpdate(row: Vm): Promise<Vm> {
    try {
      await this.vms.insert(row);
      return row;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const existing = (await this.vms.findOneBy({ hostId: row.hostId, vmid: row.vmid }))!;
      // The owner and suspension are virtman's, not Proxmox's: a sync never changes them.
      const { id: _id, createdAt: _c, ownerId: _o, owner: _ow, suspendedAt: _sa, suspendReason: _sr, ...rest } = row;
      await this.vms.update({ id: existing.id }, rest);
      return Object.assign(existing, rest);
    }
  }
}

const nodePath = (node: string) => `/nodes/${encodeURIComponent(node)}`;

/** The mirror columns from a config summary and the VM's runtime status. */
function mirrorFields(summary: VmConfigSummary, status: ListedVm) {
  return {
    ...summary,
    name: summary.name || `vm${status.vmid}`,
    status: status.status ?? 'unknown',
    template: Number(status.template ?? 0) === 1,
    uptime: Math.round(status.uptime ?? 0),
    cpuUsage: status.cpu ?? 0,
    memoryUsedMib: Math.round((status.mem ?? 0) / 1024 / 1024),
  };
}

function pickCompared(vm: Partial<Record<(typeof CONFIG_FIELDS)[number] | 'status', unknown>>) {
  const picked: Record<string, unknown> = { status: vm.status };
  for (const key of CONFIG_FIELDS) picked[key] = vm[key];
  return picked;
}

/** What a log entry keeps of a VM when it appears or goes. */
function logSummary(vm: Vm | VmView) {
  return {
    status: vm.status,
    cores: vm.cores,
    sockets: vm.sockets,
    memoryMib: vm.memoryMib,
    diskMib: vm.diskMib,
    storage: vm.storage,
    bridges: vm.nics.map((n) => n.bridge).filter(Boolean),
  };
}

const formatGib = (mib: number) => Math.round((mib / 1024) * 10) / 10;

/** A mirror row loaded with its host (and owner, when it has one). */
function toView(vm: Vm): VmView {
  const { host, owner, ...rest } = vm;
  return { ...rest, hostName: host!.name, ownerEmail: owner?.email ?? null };
}

/** What an owner sees of a VM: a mirror row or an admin view, without the host, owner or notes. */
function toOwnedView(vm: Vm | VmView): OwnedVmView {
  const { hostId: _h, ownerId: _o, description: _d, ...rest } = vm;
  const { host: _hr, owner: _or, hostName: _hn, ownerEmail: _oe, ...owned } = rest as typeof rest & Partial<Pick<Vm, 'host' | 'owner'> & Pick<VmView, 'hostName' | 'ownerEmail'>>;
  return owned;
}

function filterStatus(qb: SelectQueryBuilder<Vm>, status: VmListQuery['status']) {
  if (status === 'running') qb.andWhere("vm.status = 'running'");
  if (status === 'stopped') qb.andWhere("vm.status = 'stopped'");
  if (status === 'other') qb.andWhere("vm.status NOT IN ('running', 'stopped')");
}

function describe(error: unknown): string {
  if (error instanceof HttpException) {
    const response = error.getResponse();
    const message = typeof response === 'object' && response && 'message' in response ? (response as { message: unknown }).message : error.message;
    return Array.isArray(message) ? message.join('; ') : String(message);
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Proxmox's refusals as HTTP errors the admin area can show: 409 for a VMID
 * that's taken, 422 for what Proxmox rejected or a task that failed (its
 * message says why), 502 when the node can't be reached.
 */
function proxmoxError(error: unknown, what: string): HttpException {
  if (error instanceof HttpException) return error;
  if (!(error instanceof ProbeError)) throw error;
  const message = `${what}: ${error.message.replace(/^Proxmox answered HTTP \d+: /, '')}`;
  switch (error.code) {
    case 'http-error':
      if (/already exists/i.test(error.message)) return new ConflictException({ message, code: error.code });
      return new UnprocessableEntityException({ message, code: error.code });
    case 'task-failed':
    case 'forbidden':
      return new UnprocessableEntityException({ message, code: error.code });
    default:
      return new BadGatewayException({ message, code: error.code });
  }
}

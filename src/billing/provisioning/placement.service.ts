import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, type Repository } from 'typeorm';
import { HostsService } from '../../hosts/hosts.service.js';
import { IpPoolsService } from '../../hosts/network/ip-pools.service.js';
import { ProxmoxClient } from '../../hosts/proxmox-client.js';
import { mapLimit } from '../../common/map-limit.js';
import { Vm } from '../../vms/vm.entity.js';
import { OsImageTemplate } from '../catalog/os-image.entity.js';
import { BillingOrder } from '../orders/billing-order.entity.js';

/** What a new VM needs from a host. */
export interface PlacementNeeds {
  imageId: string;
  memoryMib: number;
  ipv4: number;
}

/** A host that could take the VM, and what it has left. */
export interface HostCandidate {
  hostId: string;
  hostName: string;
  template: { vmid: number; storage: string | null };
  /** The node's memory less what its VMs (and orders being made there) are given. */
  freeMemoryMib: number;
  totalMemoryMib: number;
  freeAddresses: number;
}

/**
 * The placement rule, on its own so it can be replaced: hosts that fit,
 * best first. For now, the most unallocated memory wins (spreading VMs out),
 * with free addresses as the tie-breaker.
 */
export function rankHosts(candidates: HostCandidate[], needs: PlacementNeeds): HostCandidate[] {
  return candidates
    .filter((c) => c.freeMemoryMib >= needs.memoryMib && c.freeAddresses >= needs.ipv4)
    .sort((a, b) => b.freeMemoryMib - a.freeMemoryMib || b.freeAddresses - a.freeAddresses || a.hostName.localeCompare(b.hostName));
}

/**
 * Picks the host a new VM goes on, automatically: an enabled host with the
 * OS image's template, room in an IP pool, and enough memory not yet given
 * to other VMs. Memory is counted as allocated (each VM's configured size),
 * not as used, so hosts aren't overcommitted.
 */
@Injectable()
export class PlacementService {
  private readonly logger = new Logger(PlacementService.name);

  constructor(
    @InjectRepository(OsImageTemplate) private readonly templates: Repository<OsImageTemplate>,
    @InjectRepository(Vm) private readonly vms: Repository<Vm>,
    @InjectRepository(BillingOrder) private readonly orders: Repository<BillingOrder>,
    private readonly hosts: HostsService,
    private readonly pools: IpPoolsService,
    private readonly proxmox: ProxmoxClient,
  ) {}

  /** Hosts that could take it now, best first. Empty: nowhere has room. */
  async candidates(needs: PlacementNeeds, exclude: string[] = []): Promise<HostCandidate[]> {
    const templates = (await this.templates.find({ where: { imageId: needs.imageId }, relations: { host: true } })).filter(
      (t) => t.host!.enabled && !exclude.includes(t.hostId),
    );
    if (!templates.length) return [];
    const hostIds = templates.map((t) => t.hostId);

    const [free, allocated, pending] = await Promise.all([
      this.pools.freeCounts(hostIds),
      this.vms
        .createQueryBuilder('vm')
        .select('vm.hostId', 'hostId')
        .addSelect('SUM(vm.memoryMib)', 'mib')
        .where('vm.hostId IN (:...hostIds)', { hostIds })
        .andWhere('vm.template = :template', { template: false })
        .groupBy('vm.hostId')
        .getRawMany<{ hostId: string; mib: string | number }>(),
      // Orders placed there whose VM isn't in the mirror yet.
      this.orders.find({ where: { hostId: In(hostIds), status: 'provisioning', vmId: IsNull() }, select: { hostId: true, spec: true } }),
    ]);

    const found = await mapLimit(templates, 4, async (t): Promise<HostCandidate | null> => {
      const addresses = free.get(t.hostId) ?? 0;
      if (addresses < needs.ipv4) return null;
      let totalMemoryMib: number;
      try {
        const { target, node } = await this.hosts.connection(t.hostId);
        const status = await this.proxmox.get<{ memory?: { total?: number } }>(target, `/nodes/${encodeURIComponent(node)}/status`);
        totalMemoryMib = Math.floor((status.memory?.total ?? 0) / 1024 / 1024);
      } catch (error) {
        this.logger.warn(`Placement skipped ${t.host!.name}: ${error instanceof Error ? error.message : String(error)}`);
        return null;
      }
      const used =
        Number(allocated.find((a) => a.hostId === t.hostId)?.mib ?? 0) +
        pending.filter((o) => o.hostId === t.hostId).reduce((sum, o) => sum + o.spec.memoryMib, 0);
      return {
        hostId: t.hostId,
        hostName: t.host!.name,
        template: { vmid: t.vmid, storage: t.storage },
        freeMemoryMib: totalMemoryMib - used,
        totalMemoryMib,
        freeAddresses: addresses,
      };
    });
    return rankHosts(found.filter((c): c is HostCandidate => c !== null), needs);
  }
}

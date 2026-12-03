import { randomUUID } from 'node:crypto';
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { containsPattern, paginate, type Page } from '../common/list-query.js';
import type { LogListQuery } from '../common/log-list-query.js';
import { requestContext } from '../common/request-context.js';
import { LogVm } from './log-vm.entity.js';

/**
 * Who changed a VM, and through what. `actor` is null from the CLI and syncs.
 * `client`: the VM's owner, from the client area. `billing`: the store
 * (provisioning a paid order, suspending an unpaid one).
 */
export interface VmChangeSource {
  actor: { id: string; email: string } | null;
  via: 'admin' | 'client' | 'cli' | 'sync' | 'billing';
}

export const SYNC_SOURCE: VmChangeSource = { actor: null, via: 'sync' };

export type VmLogEvent =
  | 'created'
  | 'updated'
  | 'deleted'
  | 'started'
  | 'shutdown'
  | 'stopped'
  | 'rebooted'
  | 'assigned'
  | 'discovered'
  | 'changed-externally'
  | 'vanished'
  | 'suspended'
  | 'unsuspended';

export interface VmLogEntry {
  event: VmLogEvent;
  vm: { id: string; vmid: number; name: string; hostId: string };
  hostName: string;
  source: VmChangeSource;
  details?: Record<string, unknown> | null;
}

/** Writes `log_vms`. A failed log write is reported but never fails the change it describes. */
@Injectable()
export class VmLogService implements OnModuleDestroy {
  private readonly logger = new Logger(VmLogService.name);
  private readonly pending = new Set<Promise<void>>();

  constructor(@InjectRepository(LogVm) private readonly logs: Repository<LogVm>) {}

  async onModuleDestroy() {
    await this.flush();
  }

  async flush(): Promise<void> {
    await Promise.all(this.pending);
  }

  record(entry: VmLogEntry): Promise<void> {
    // Background syncs have no request: no IP or user agent.
    const { ip, userAgent } = entry.source.via === 'sync' || entry.source.via === 'billing' ? {} : requestContext.get();
    const write = this.logs
      .insert({
        id: randomUUID(),
        event: entry.event,
        vmId: entry.vm.id,
        vmid: entry.vm.vmid,
        vmName: entry.vm.name,
        hostId: entry.vm.hostId,
        hostName: entry.hostName,
        actorId: entry.source.actor?.id ?? null,
        actorEmail: entry.source.actor?.email ?? null,
        via: entry.source.via,
        details: (entry.details && Object.keys(entry.details).length ? entry.details : null) as LogVm['details'],
        ip: ip ?? null,
        userAgent: userAgent ?? null,
        createdAt: new Date(),
      })
      .then(
        () => undefined,
        (error: unknown) => this.logger.error(`Could not write log_vms (${entry.event})`, error as Error),
      )
      .finally(() => this.pending.delete(write));
    this.pending.add(write);
    return write;
  }

  /** One VM's history (also after it was deleted), newest first by default. */
  list(vmId: string, query: LogListQuery): Promise<Page<LogVm>> {
    const qb = this.logs.createQueryBuilder('log').where('log.vmId = :vmId', { vmId });
    if (query.event) qb.andWhere('log.event = :event', { event: query.event });
    if (query.search) {
      qb.andWhere("(log.actorEmail LIKE :search ESCAPE '!' OR log.ip LIKE :search ESCAPE '!')", {
        search: containsPattern(query.search),
      });
    }
    return paginate(qb, query, { createdAt: 'log.createdAt', event: 'log.event' }, 'log.id');
  }
}

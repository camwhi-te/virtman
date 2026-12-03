import { randomUUID } from 'node:crypto';
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { containsPattern, paginate, type Page } from '../common/list-query.js';
import type { LogListQuery } from '../common/log-list-query.js';
import { requestContext } from '../common/request-context.js';
import { LogHost } from './log-host.entity.js';

/** Who changed a host, and through what. `actor` is null from the CLI. */
export interface HostChangeSource {
  actor: { id: string; email: string } | null;
  via: 'admin' | 'cli';
}

export interface HostLogEntry {
  event: 'created' | 'updated' | 'secret-rotated' | 'connection-tested' | 'deleted' | 'ip-updated' | 'pool-added' | 'pool-updated' | 'pool-removed';
  host: { id: string; name: string };
  source: HostChangeSource;
  details?: Record<string, unknown> | null;
}

/**
 * Writes `log_hosts`. A failed log write is reported but never fails the
 * change it describes (like UserLogService).
 */
@Injectable()
export class HostLogService implements OnModuleDestroy {
  private readonly logger = new Logger(HostLogService.name);
  private readonly pending = new Set<Promise<void>>();

  constructor(@InjectRepository(LogHost) private readonly logs: Repository<LogHost>) {}

  async onModuleDestroy() {
    await this.flush();
  }

  /** Waits for every log write started so far. */
  async flush(): Promise<void> {
    await Promise.all(this.pending);
  }

  record(entry: HostLogEntry): Promise<void> {
    const { ip, userAgent } = requestContext.get();
    const write = this.logs
      .insert({
        id: randomUUID(),
        event: entry.event,
        hostId: entry.host.id,
        hostName: entry.host.name,
        actorId: entry.source.actor?.id ?? null,
        actorEmail: entry.source.actor?.email ?? null,
        via: entry.source.via,
        details: (entry.details && Object.keys(entry.details).length ? entry.details : null) as LogHost['details'],
        ip: ip ?? null,
        userAgent: userAgent ?? null,
        createdAt: new Date(),
      })
      .then(
        () => undefined,
        (error: unknown) => this.logger.error(`Could not write log_hosts (${entry.event})`, error as Error),
      )
      .finally(() => this.pending.delete(write));
    this.pending.add(write);
    return write;
  }

  /** One host's history (also after it was deleted), newest first by default. */
  async list(hostId: string, query: LogListQuery): Promise<Page<LogHost>> {
    const qb = this.logs.createQueryBuilder('log').where('log.hostId = :hostId', { hostId });
    if (query.event) qb.andWhere('log.event = :event', { event: query.event });
    if (query.search) {
      qb.andWhere("(log.actorEmail LIKE :search ESCAPE '!' OR log.ip LIKE :search ESCAPE '!')", {
        search: containsPattern(query.search),
      });
    }
    return paginate(qb, query, { createdAt: 'log.createdAt', event: 'log.event' }, 'log.id');
  }
}

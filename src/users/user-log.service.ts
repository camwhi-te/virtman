import { randomUUID } from 'node:crypto';
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { containsPattern, paginate, type Page } from '../common/list-query.js';
import type { LogListQuery } from '../common/log-list-query.js';
import { requestContext } from '../common/request-context.js';
import { LogUser } from './log-user.entity.js';

/** Who made a change, and through what. `actor` is null for the CLI and self-registration. */
export interface ChangeSource {
  actor: { id: string; email: string } | null;
  via: 'admin' | 'cli' | 'register';
}

export interface UserLogEntry {
  event: string;
  user: { id: string; email: string };
  source: ChangeSource;
  details?: Record<string, unknown> | null;
}

/** `{ field: { from, to } }` for each field whose value differs. */
export function diff<T extends object>(before: T, after: Partial<T>): Record<string, { from: unknown; to: unknown }> {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const [key, to] of Object.entries(after)) {
    const from = before[key as keyof T];
    // Compared as JSON, so Dates and nulls compare by value.
    if (to !== undefined && JSON.stringify(from) !== JSON.stringify(to)) changes[key] = { from, to };
  }
  return changes;
}

/**
 * Writes `log_users`. A failed log write is reported but never fails the
 * change it describes (see SessionLogService).
 */
@Injectable()
export class UserLogService implements OnModuleDestroy {
  private readonly logger = new Logger(UserLogService.name);
  private readonly pending = new Set<Promise<void>>();

  constructor(@InjectRepository(LogUser) private readonly logs: Repository<LogUser>) {}

  async onModuleDestroy() {
    await this.flush();
  }

  /** Waits for every log write started so far. */
  async flush(): Promise<void> {
    await Promise.all(this.pending);
  }

  record(entry: UserLogEntry): Promise<void> {
    const { ip, userAgent } = requestContext.get();
    const write = this.logs
      .insert({
        id: randomUUID(),
        event: entry.event,
        userId: entry.user.id,
        email: entry.user.email,
        actorId: entry.source.actor?.id ?? null,
        actorEmail: entry.source.actor?.email ?? null,
        via: entry.source.via,
        details: (entry.details && Object.keys(entry.details).length ? entry.details : null) as LogUser['details'],
        ip: ip ?? null,
        userAgent: userAgent ?? null,
        createdAt: new Date(),
      })
      .then(
        () => undefined,
        (error: unknown) => this.logger.error(`Could not write log_users (${entry.event})`, error as Error),
      )
      .finally(() => this.pending.delete(write));
    this.pending.add(write);
    return write;
  }

  /** One user's history, newest first by default. */
  async list(userId: string, query: LogListQuery): Promise<Page<LogUser>> {
    const qb = this.logs.createQueryBuilder('log').where('log.userId = :userId', { userId });
    if (query.event) qb.andWhere('log.event = :event', { event: query.event });
    if (query.search) {
      qb.andWhere("(log.actorEmail LIKE :search ESCAPE '!' OR log.ip LIKE :search ESCAPE '!')", {
        search: containsPattern(query.search),
      });
    }
    return paginate(qb, query, { createdAt: 'log.createdAt', event: 'log.event' }, 'log.id');
  }
}

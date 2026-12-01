import { randomUUID } from 'node:crypto';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { AuthenticationEvents, type AuthenticationEvent } from '@nestjs/authentication';
import type { Subscription } from 'rxjs';
import type { Repository } from 'typeorm';
import { containsPattern, paginate, type Page } from '../common/list-query.js';
import type { LogListQuery } from '../common/log-list-query.js';
import { requestContext } from '../common/request-context.js';
import { LogSession } from './log-session.entity.js';

export interface SessionLogEntry {
  event: string;
  userId?: string | null;
  email?: string | null;
  sessionId?: string | null;
  method?: string | null;
  reason?: string | null;
  details?: Record<string, unknown> | null;
}

/**
 * Writes `log_sessions`. Every event @nestjs/authentication publishes
 * (sign-in, sign-out, and later 2FA, password reset, OAuth) is recorded
 * automatically; the app records what the package can't see itself
 * (failed sign-ins, registrations) with `record()`.
 *
 * A failed log write is reported but never fails the sign-in it describes.
 */
@Injectable()
export class SessionLogService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SessionLogService.name);
  private subscription?: Subscription;
  /** Writes still in flight, so shutdown (and tests) can wait for them. */
  private readonly pending = new Set<Promise<void>>();

  constructor(
    @InjectRepository(LogSession) private readonly logs: Repository<LogSession>,
    private readonly events: AuthenticationEvents,
  ) {}

  onModuleInit() {
    this.subscription = this.events.events$.subscribe((event) => {
      const entry = fromEvent(event);
      if (entry) void this.record(entry);
    });
  }

  async onModuleDestroy() {
    this.subscription?.unsubscribe();
    await this.flush();
  }

  /** Waits for every log write started so far. */
  async flush(): Promise<void> {
    await Promise.all(this.pending);
  }

  record(entry: SessionLogEntry): Promise<void> {
    // Read the caller now, synchronously, while still inside the request.
    const { ip, userAgent } = requestContext.get();
    const write = this.logs
      .insert({
        id: randomUUID(),
        event: entry.event,
        userId: entry.userId ?? null,
        email: entry.email ?? null,
        sessionId: entry.sessionId ?? null,
        method: entry.method ?? null,
        reason: entry.reason ?? null,
        ip: ip ?? null,
        userAgent: userAgent ?? null,
        details: (entry.details && Object.keys(entry.details).length ? entry.details : null) as LogSession['details'],
        createdAt: new Date(),
      })
      .then(
        () => undefined,
        (error: unknown) => this.logger.error(`Could not write log_sessions (${entry.event})`, error as Error),
      )
      .finally(() => this.pending.delete(write));
    this.pending.add(write);
    return write;
  }

  /** One user's authentication history, newest first by default. */
  async list(userId: string, query: LogListQuery): Promise<Page<LogSession>> {
    const qb = this.logs.createQueryBuilder('log').where('log.userId = :userId', { userId });
    if (query.event) qb.andWhere('log.event = :event', { event: query.event });
    if (query.search) {
      qb.andWhere("(log.ip LIKE :search ESCAPE '!' OR log.userAgent LIKE :search ESCAPE '!')", {
        search: containsPattern(query.search),
      });
    }
    return paginate(qb, query, { createdAt: 'log.createdAt', event: 'log.event' }, 'log.id');
  }
}

/** Maps a package event to a log row. */
function fromEvent(event: AuthenticationEvent): SessionLogEntry | null {
  switch (event.type) {
    case 'sign-in':
      return {
        event: 'sign-in',
        userId: event.userId,
        sessionId: event.sessionId ?? event.tokenFamilyId,
        method: event.method,
        details: { mfa: event.mfa },
      };
    case 'sign-out':
      return {
        event: event.everywhere ? 'sign-out-everywhere' : 'sign-out',
        userId: event.userId,
        sessionId: event.sessionId ?? event.tokenFamilyId,
      };
    case 'session-touch-failed':
      // Operational, not an audit event: it can fire on every request during an outage.
      return null;
    default: {
      const { type, ...rest } = event;
      const { userId, email, method, ...details } = rest as Record<string, unknown>;
      return {
        event: type,
        userId: typeof userId === 'string' ? userId : null,
        email: typeof email === 'string' ? email : null,
        method: typeof method === 'string' ? method : null,
        details,
      };
    }
  }
}

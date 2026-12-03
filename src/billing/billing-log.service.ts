import { randomUUID } from 'node:crypto';
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { containsPattern, paginate, type Page } from '../common/list-query.js';
import type { LogListQuery } from '../common/log-list-query.js';
import { requestContext } from '../common/request-context.js';
import { LogBilling } from './log-billing.entity.js';

/**
 * Who did something to billing, and through what. `stripe`: a change the
 * sync found in Stripe. `system`: the worker's own decision (provisioning,
 * suspending). Both have no actor.
 */
export interface BillingSource {
  actor: { id: string; email: string } | null;
  via: 'admin' | 'client' | 'cli' | 'stripe' | 'system';
}

export const STRIPE_SOURCE: BillingSource = { actor: null, via: 'stripe' };
export const SYSTEM_SOURCE: BillingSource = { actor: null, via: 'system' };

export type BillingSubject = 'product' | 'price' | 'image' | 'customer' | 'subscription' | 'invoice' | 'payment' | 'order' | 'pool' | 'sync';

export interface BillingLogEntry {
  event: string;
  subject: { type: BillingSubject; id: string | null };
  userId?: string | null;
  source: BillingSource;
  details?: Record<string, unknown> | null;
}

/** Writes `log_billing`. A failed log write is reported but never fails the change it describes. */
@Injectable()
export class BillingLogService implements OnModuleDestroy {
  private readonly logger = new Logger(BillingLogService.name);
  private readonly pending = new Set<Promise<void>>();

  constructor(@InjectRepository(LogBilling) private readonly logs: Repository<LogBilling>) {}

  async onModuleDestroy() {
    await this.flush();
  }

  async flush(): Promise<void> {
    await Promise.all(this.pending);
  }

  record(entry: BillingLogEntry): Promise<void> {
    const fromRequest = entry.source.via === 'admin' || entry.source.via === 'client';
    const { ip, userAgent } = fromRequest ? requestContext.get() : {};
    const write = this.logs
      .insert({
        id: randomUUID(),
        event: entry.event,
        subjectType: entry.subject.type,
        subjectId: entry.subject.id,
        userId: entry.userId ?? null,
        actorId: entry.source.actor?.id ?? null,
        actorEmail: entry.source.actor?.email ?? null,
        via: entry.source.via,
        details: (entry.details && Object.keys(entry.details).length ? entry.details : null) as LogBilling['details'],
        ip: ip ?? null,
        userAgent: userAgent ?? null,
        createdAt: new Date(),
      })
      .then(
        () => undefined,
        (error: unknown) => this.logger.error(`Could not write log_billing (${entry.event})`, error as Error),
      )
      .finally(() => this.pending.delete(write));
    this.pending.add(write);
    return write;
  }

  /** One subject's history (an order, a subscription, …), newest first by default. */
  list(subject: { type: BillingSubject; id: string }, query: LogListQuery): Promise<Page<LogBilling>> {
    const qb = this.logs
      .createQueryBuilder('log')
      .where('log.subjectType = :type AND log.subjectId = :id', subject);
    if (query.event) qb.andWhere('log.event = :event', { event: query.event });
    if (query.search) {
      qb.andWhere("(log.actorEmail LIKE :search ESCAPE '!' OR log.ip LIKE :search ESCAPE '!')", { search: containsPattern(query.search) });
    }
    return paginate(qb, query, { createdAt: 'log.createdAt', event: 'log.event' }, 'log.id');
  }
}

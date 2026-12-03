import { AsyncLocalStorage } from 'node:async_hooks';
import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { QueryFailedError, type DataSource, type EntityManager, type EntityTarget, type FindOptionsWhere, type ObjectLiteral } from 'typeorm';

/** A transaction run by Exclusive: its manager, and row locks that hold until it ends. */
export class ExclusiveTx {
  constructor(
    readonly manager: EntityManager,
    private readonly rowLocks: boolean,
  ) {}

  /**
   * Reads one row and locks it for writing (`SELECT … FOR UPDATE` on MySQL)
   * until the transaction ends: another transaction that locks it waits.
   * On SQLite every exclusive transaction already runs alone (see Exclusive).
   */
  lock<E extends ObjectLiteral>(entity: EntityTarget<E>, where: FindOptionsWhere<E>): Promise<E | null> {
    return this.manager.findOne(entity, { where, ...(this.rowLocks ? { lock: { mode: 'pessimistic_write' as const } } : {}) });
  }
}

/** MySQL's answers when two transactions wait on each other: safe to run again. */
const RETRYABLE = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']);
const MAX_ATTEMPTS = 4;

/**
 * Exclusive database transactions for writes that must not interleave
 * (billing: orders changing state, money, IP reservations).
 *
 * - MySQL: a transaction; `tx.lock()` takes row locks (`FOR UPDATE`), so
 *   whoever locks a row second waits for the first to commit, and reads it
 *   as it was left. Deadlocks and lock timeouts are retried.
 * - SQLite (better-sqlite3): TypeORM shares one connection, so two
 *   transactions at once would nest as savepoints of each other. Here they
 *   queue instead: one runs at a time, which also makes them exclusive.
 *
 * Calls made inside a running exclusive transaction join it, rather than
 * waiting for it (which would never finish). Keep them short and database
 * only: never wait on Stripe or Proxmox inside one; claim a row's state
 * first, call out, then record the result in a second transaction.
 */
@Injectable()
export class Exclusive {
  private readonly logger = new Logger(Exclusive.name);
  private readonly current = new AsyncLocalStorage<ExclusiveTx>();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly mysql: boolean;

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    this.mysql = dataSource.options.type === 'mysql';
  }

  run<T>(fn: (tx: ExclusiveTx) => Promise<T>): Promise<T> {
    const outer = this.current.getStore();
    if (outer) return fn(outer);
    if (this.mysql) return this.withRetries(fn);
    const run = this.queue.then(() => this.once(fn));
    // The next one waits for this one, however it ends.
    this.queue = run.catch(() => undefined);
    return run;
  }

  private once<T>(fn: (tx: ExclusiveTx) => Promise<T>): Promise<T> {
    return this.dataSource.transaction((manager) => {
      const tx = new ExclusiveTx(manager, this.mysql);
      return this.current.run(tx, () => fn(tx));
    });
  }

  private async withRetries<T>(fn: (tx: ExclusiveTx) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.once(fn);
      } catch (error) {
        const code = error instanceof QueryFailedError ? (error.driverError as { code?: string } | undefined)?.code : undefined;
        if (!code || !RETRYABLE.has(code) || attempt >= MAX_ATTEMPTS) throw error;
        this.logger.warn(`Transaction hit ${code}: retrying (${attempt}/${MAX_ATTEMPTS - 1})`);
        await new Promise((resolve) => setTimeout(resolve, 20 * attempt + Math.random() * 30));
      }
    }
  }
}

/** One Exclusive for the whole app: its SQLite queue only works if everyone shares it. */
@Global()
@Module({ providers: [Exclusive], exports: [Exclusive] })
export class ExclusiveModule {}

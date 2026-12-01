import { z } from 'zod';
import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';

/**
 * Paginated, sorted, filtered lists: the query string every admin table sends
 * and the envelope it gets back. Each list adds its own filters with
 * `.extend()` and maps its sortable keys to columns, so a client can never
 * sort by a column the endpoint didn't choose to expose.
 *
 *   GET /api/admin/users?page=2&pageSize=25&sort=email&order=asc&search=ali&role=admin
 */
export const PAGE_SIZES = [10, 25, 50, 100] as const;

export function listQuerySchema<const S extends readonly [string, ...string[]]>(
  sortable: S,
  defaults: { sort: S[number]; order: 'asc' | 'desc' },
) {
  return z.object({
    page: z.coerce.number().int().min(1).max(1_000_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    sort: z.enum(sortable).default(defaults.sort as never),
    order: z.enum(['asc', 'desc']).default(defaults.order),
    /** Blank means no search. */
    search: z
      .string()
      .trim()
      .max(254)
      .optional()
      .transform((s) => s || undefined),
  });
}

export interface ListQuery<S extends string = string> {
  page: number;
  pageSize: number;
  sort: S;
  order: 'asc' | 'desc';
  search?: string;
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

/**
 * Applies sort, a stable tie-breaker and the page window, and runs the query.
 * `columns` maps each sortable key to a column expression (`user.email`).
 */
export async function paginate<E extends ObjectLiteral, S extends string>(
  qb: SelectQueryBuilder<E>,
  query: ListQuery<S>,
  columns: Record<S, string>,
  tieBreaker: string,
): Promise<Page<E>> {
  const order = query.order === 'asc' ? 'ASC' : 'DESC';
  qb.orderBy(columns[query.sort], order);
  // Without it, rows with equal sort values can move between pages.
  if (columns[query.sort] !== tieBreaker) qb.addOrderBy(tieBreaker, order);
  qb.skip((query.page - 1) * query.pageSize).take(query.pageSize);

  const [items, total] = await qb.getManyAndCount();
  return {
    items,
    page: query.page,
    pageSize: query.pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
  };
}

export function mapPage<T, U>(page: Page<T>, fn: (item: T) => U): Page<U> {
  return { ...page, items: page.items.map(fn) };
}

/**
 * A LIKE pattern matching `term` anywhere, with its wildcards escaped. Use
 * with `ESCAPE '!'`: `!` is an escape character on SQLite and MySQL alike,
 * where a backslash literal is written differently in each.
 */
export function containsPattern(term: string): string {
  return `%${term.replace(/[!%_]/g, (c) => `!${c}`)}%`;
}

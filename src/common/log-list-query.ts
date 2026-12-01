import { z } from 'zod';
import { listQuerySchema } from './list-query.js';

/** The query every `log_*` table view takes: newest first, filterable by event. */
export const logListQuerySchema = listQuerySchema(['createdAt', 'event'], {
  sort: 'createdAt',
  order: 'desc',
}).extend({
  event: z.string().trim().max(40).optional().transform((s) => s || undefined),
});
export type LogListQuery = z.infer<typeof logListQuerySchema>;

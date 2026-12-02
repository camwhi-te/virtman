import { z } from 'zod';
import { listQuerySchema } from '../../common/list-query.js';
import { formatIpv4, parseCidr, parseIpv4 } from './ipv4.js';

export const ipv4Schema = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const n = parseIpv4(v);
    if (n === null) {
      ctx.addIssue({ code: 'custom', message: 'Not an IPv4 address' });
      return z.NEVER;
    }
    return formatIpv4(n);
  });

/** `free`: usable and unreserved. `used`: by the node, the gateway or a guest. `noted`: has a note. */
export const IP_FILTERS = ['free', 'used', 'reserved', 'conflict', 'noted'] as const;

export const ipListQuerySchema = listQuerySchema(['address'], { sort: 'address', order: 'asc' }).extend({
  subnet: z
    .string()
    .trim()
    .refine((v) => parseCidr(v) !== null, 'A subnet looks like 203.0.113.0/27')
    .optional(),
  status: z.enum(IP_FILTERS).optional(),
});
export type IpListQuery = z.infer<typeof ipListQuerySchema>;

/** Virtman's own record of an address. A blank note removes it. */
export const updateIpSchema = z
  .object({
    reserved: z.boolean().optional(),
    note: z
      .string()
      .max(500)
      .transform((v) => v.trim() || null)
      .nullable()
      .optional(),
  })
  .strict()
  .refine((b) => b.reserved !== undefined || b.note !== undefined, { message: 'Nothing to change' });
export type UpdateIp = z.infer<typeof updateIpSchema>;

import { z } from 'zod';
import { listQuerySchema } from '../common/list-query.js';

export const PROXMOX_DEFAULT_PORT = 8006;

export const hostIdSchema = z.uuid();

export const hostNameSchema = z.string().trim().min(1, 'Give the host a name').max(100);

/**
 * The API's address as people type it (`pve1`, `pve1.lan:8006`,
 * `https://10.0.0.5:8006/`) → its origin, `https://pve1.lan:8006`. Port 8006
 * unless one is given; https only; no path, query or credentials.
 */
export const hostUrlSchema = z
  .string()
  .trim()
  .min(1, 'Give the API address')
  .max(250)
  .transform((input, ctx) => {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`;
    let url: URL;
    try {
      url = new URL(withScheme);
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Not a valid address' });
      return z.NEVER;
    }
    if (url.protocol !== 'https:') {
      ctx.addIssue({ code: 'custom', message: 'Proxmox serves its API over https://' });
      return z.NEVER;
    }
    if (url.username || url.password || (url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) {
      ctx.addIssue({ code: 'custom', message: 'Give just the address and port, e.g. https://pve1.example.com:8006' });
      return z.NEVER;
    }
    // URL drops an explicit :443 (the https default), so look for it in the input.
    const explicitPort = url.port || (/^[^/]*\/\/[^/]*:443(\/|$)/.test(withScheme) ? '443' : '');
    return `https://${url.hostname}:${explicitPort || PROXMOX_DEFAULT_PORT}`;
  });

/** Proxmox's token ID: `user@realm!tokenname`. */
export const tokenIdSchema = z
  .string()
  .trim()
  .max(200)
  .regex(
    /^[^\s@!:]+@[A-Za-z][A-Za-z0-9._-]*![A-Za-z][A-Za-z0-9._-]*$/,
    'A token ID looks like user@realm!tokenname, e.g. root@pam!virtman',
  );

export const tokenSecretSchema = z
  .string()
  .trim()
  .min(1, 'Give the token secret')
  .max(200)
  .regex(/^[\x21-\x7e]+$/, 'The secret has characters a Proxmox token secret never has');

/** 64 hex digits, with or without colons, any case → `AA:BB:…`. Blank means no pin. */
export const fingerprintSchema = z
  .string()
  .trim()
  .transform((v, ctx) => {
    if (!v) return null;
    const hex = v.replace(/[:\s]/g, '').toUpperCase();
    if (!/^[0-9A-F]{64}$/.test(hex)) {
      ctx.addIssue({ code: 'custom', message: 'A SHA-256 fingerprint is 64 hex digits (AA:BB:…)' });
      return z.NEVER;
    }
    return hex.match(/../g)!.join(':');
  })
  .nullable();

export const tagSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, 'Tags are letters, digits, . _ and -, starting with a letter or digit (at most 64)');

export const tagsSchema = z
  .array(tagSchema)
  .max(20, 'At most 20 tags')
  .transform((tags) => [...new Set(tags)].sort());

const notesSchema = z
  .string()
  .max(2000)
  .transform((v) => v.trim() || null)
  .nullable();

/** `force`: save even when the connection check fails. */
const force = z.boolean().default(false);

export const createHostSchema = z
  .object({
    name: hostNameSchema,
    url: hostUrlSchema,
    tokenId: tokenIdSchema,
    tokenSecret: tokenSecretSchema,
    fingerprint: fingerprintSchema.optional().transform((v) => v ?? null),
    enabled: z.boolean().default(true),
    notes: notesSchema.optional().transform((v) => v ?? null),
    tags: tagsSchema.default([]),
    force,
  })
  .strict();
export type CreateHost = z.infer<typeof createHostSchema>;

export const updateHostSchema = z
  .object({
    name: hostNameSchema.optional(),
    url: hostUrlSchema.optional(),
    tokenId: tokenIdSchema.optional(),
    /** Absent keeps the stored secret. */
    tokenSecret: tokenSecretSchema.optional(),
    fingerprint: fingerprintSchema.optional(),
    enabled: z.boolean().optional(),
    notes: notesSchema.optional(),
    tags: tagsSchema.optional(),
    force,
  })
  .strict()
  .refine((body) => Object.keys(body).some((k) => k !== 'force'), { message: 'Nothing to change' });
export type UpdateHost = z.infer<typeof updateHostSchema>;

export const HOST_HEALTH = ['ok', 'failing', 'unchecked'] as const;

export const hostListQuerySchema = listQuerySchema(['name', 'url', 'createdAt', 'updatedAt', 'lastCheckAt'], {
  sort: 'name',
  order: 'asc',
}).extend({
  tag: tagSchema.optional(),
  status: z.enum(['enabled', 'disabled']).optional(),
  health: z.enum(HOST_HEALTH).optional(),
});
export type HostListQuery = z.infer<typeof hostListQuerySchema>;

export const certificateQuerySchema = z.object({ url: hostUrlSchema });

/** The `format` scripts/pve-enroll.sh writes. */
export const ENROLMENT_FORMAT = 'virtman-host/1';

/**
 * What scripts/pve-enroll.sh prints on a node: a host's details, ready to
 * add. `node`, `pveVersion` and `generatedAt` are informational (the check
 * finds the real values) and dropped here.
 */
export const hostEnrolmentSchema = z.object({
  format: z.literal(ENROLMENT_FORMAT, {
    error: `Not a virtman enrolment file (expected "format": "${ENROLMENT_FORMAT}")`,
  }),
  name: hostNameSchema,
  url: hostUrlSchema,
  tokenId: tokenIdSchema,
  tokenSecret: tokenSecretSchema,
  fingerprint: fingerprintSchema.optional().transform((v) => v ?? null),
  tags: tagsSchema.default([]),
  notes: notesSchema.optional().transform((v) => v ?? null),
});
export type HostEnrolment = z.infer<typeof hostEnrolmentSchema>;

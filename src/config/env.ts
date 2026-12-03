import { z } from 'zod';

const database = {
  /** `sqlite` for local development, `mysql` for production. */
  DB_TYPE: z.enum(['sqlite', 'mysql']).default('sqlite'),
  /** SQLite file, used when DB_TYPE=sqlite. */
  DB_SQLITE_PATH: z.string().min(1).default('data/dev.sqlite'),
  /** mysql://user:pass@host:3306/database, used when DB_TYPE=mysql. */
  DB_MYSQL_URL: z.url().optional(),
};

const mysqlNeedsUrl: [
  (env: { DB_TYPE: string; DB_MYSQL_URL?: string }) => boolean,
  { message: string; path: string[] },
] = [
  (env) => env.DB_TYPE !== 'mysql' || !!env.DB_MYSQL_URL,
  { message: 'DB_MYSQL_URL is required when DB_TYPE=mysql', path: ['DB_MYSQL_URL'] },
];

/** Every environment variable the app reads, validated once at startup. */
export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),

    ...database,

    /**
     * Session cookie `Secure` flag. Keep it on: browsers accept Secure cookies from
     * http://localhost too. Turn off only for plain HTTP on another host.
     */
    SESSION_COOKIE_SECURE: z.stringbool().default(true),
    /** Express `trust proxy` setting, so request IPs are the client's behind a load balancer. */
    TRUST_PROXY: z.string().optional(),

    /**
     * Encrypts Proxmox API token secrets at rest (AES-256-GCM): 32 random
     * bytes, base64. Generate with `openssl rand -base64 32`. Losing or
     * changing it makes every stored secret unreadable: they'd have to be set again.
     */
    HOSTS_ENCRYPTION_KEY: z
      .string({ error: 'Required: generate one with `openssl rand -base64 32`' })
      .trim()
      .refine((v) => /^[A-Za-z0-9+/]+={0,2}$/.test(v) && Buffer.from(v, 'base64').length === 32, {
        message: 'Must be 32 random bytes, base64-encoded (openssl rand -base64 32)',
      }),

    /**
     * How often (minutes) the background worker re-reads every enabled host's
     * VMs into the `vms` mirror, so changes made outside virtman show up.
     * 0 turns the worker off ("Sync now" still works).
     */
    VMS_SYNC_INTERVAL_MINUTES: z.coerce.number().min(0).max(1440).default(5),

    /**
     * How often (seconds) the background worker samples every running VM's
     * CPU, memory, disk and network use into `log_vm_metrics`. 0 turns it
     * off (charts then show only what was sampled before; live views still work).
     */
    VM_METRICS_INTERVAL_SECONDS: z.coerce
      .number()
      .int()
      .refine((v) => v === 0 || (v >= 10 && v <= 3600), { message: 'Use 0 (off) or 10 to 3600 seconds' })
      .default(60),
    /** How long one-minute samples are kept. At least 25 hours: the 24-hour chart reads them. */
    VM_METRICS_RAW_HOURS: z.coerce.number().int().min(25).max(24 * 31).default(48),
    /** How long hourly rollups are kept. At least 31 days: the 30-day chart reads them. */
    VM_METRICS_HOURLY_DAYS: z.coerce.number().int().min(31).max(3650).default(90),

    /**
     * Stripe secret (`sk_test_…`/`sk_live_…`) or restricted (`rk_…`) key.
     * Optional: without it, billing reports itself as not configured.
     */
    STRIPE_SECRET_KEY: z
      .string()
      .trim()
      .regex(/^(sk|rk)_(test|live)_[A-Za-z0-9]+$/, { message: 'Must be a Stripe secret key (sk_test_… or sk_live_…)' })
      .optional(),

    /** Every price is in this currency (ISO 4217, lowercase as Stripe writes it). */
    BILLING_CURRENCY: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z]{3}$/, { message: 'A three-letter currency code, e.g. gbp' })
      .default('gbp'),
    /**
     * How often (seconds) the billing worker reads new Stripe events and
     * updates the mirror (customers, subscriptions, invoices, payments,
     * products), then provisions paid orders and suspends unpaid VMs. 0 turns it off.
     */
    BILLING_SYNC_INTERVAL_SECONDS: z.coerce
      .number()
      .int()
      .refine((v) => v === 0 || (v >= 10 && v <= 3600), { message: 'Use 0 (off) or 10 to 3600 seconds' })
      .default(30),
    /** How often (minutes) everything is re-read from Stripe, to catch what events missed. */
    BILLING_RECONCILE_MINUTES: z.coerce.number().int().min(5).max(1440).default(60),
    /** Days a cancelled subscription's VM stays suspended before it's deleted. */
    BILLING_TERMINATE_AFTER_DAYS: z.coerce.number().int().min(0).max(365).default(7),
    /**
     * The address customers reach virtman at (https://cloud.example.com), for
     * Stripe Checkout and the Customer Portal to send them back to. Unset: the
     * request's own origin.
     */
    APP_URL: z
      .url()
      .transform((v) => v.replace(/\/+$/, ''))
      .optional(),
  })
  .refine(...mysqlNeedsUrl);

export type Env = z.infer<typeof envSchema>;

/** Only the database settings: for the TypeORM CLI, which needs nothing else. */
export const databaseEnvSchema = z.object(database).refine(...mysqlNeedsUrl);

export function validateEnv(config: Record<string, unknown>): Env {
  return parseOrThrow(envSchema, config);
}

export function validateDatabaseEnv(config: Record<string, unknown>) {
  return parseOrThrow(databaseEnvSchema, config);
}

function parseOrThrow<S extends z.ZodType>(schema: S, config: Record<string, unknown>): z.infer<S> {
  const result = schema.safeParse(config);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

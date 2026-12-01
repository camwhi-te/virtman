import { z } from 'zod';

/** Every environment variable the app reads, validated once at startup. */
export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),

    /** `sqlite` for local development, `mysql` for production. */
    DB_TYPE: z.enum(['sqlite', 'mysql']).default('sqlite'),
    /** SQLite file, used when DB_TYPE=sqlite. */
    DB_SQLITE_PATH: z.string().min(1).default('data/dev.sqlite'),
    /** mysql://user:pass@host:3306/database, used when DB_TYPE=mysql. */
    DB_MYSQL_URL: z.url().optional(),

    /**
     * Session cookie `Secure` flag. Keep it on: browsers accept Secure cookies from
     * http://localhost too. Turn off only for plain HTTP on another host.
     */
    SESSION_COOKIE_SECURE: z.stringbool().default(true),
    /** Express `trust proxy` setting, so request IPs are the client's behind a load balancer. */
    TRUST_PROXY: z.string().optional(),
  })
  .refine((env) => env.DB_TYPE !== 'mysql' || env.DB_MYSQL_URL, {
    message: 'DB_MYSQL_URL is required when DB_TYPE=mysql',
    path: ['DB_MYSQL_URL'],
  });

export type Env = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): Env {
  const result = envSchema.safeParse(config);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

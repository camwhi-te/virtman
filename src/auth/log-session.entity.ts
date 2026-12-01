import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * Append-only history of authentication: sign-ins (successful and failed),
 * sign-outs, revocations, registrations, and later 2FA and OAuth events.
 * No foreign keys, so the history outlives deleted users and sessions.
 */
@Entity('log_sessions')
@Index('idx_log_sessions_user_created', ['userId', 'createdAt'])
export class LogSession {
  @PrimaryColumn({ type: 'varchar', length: 36 })
  id: string;

  /** `sign-in`, `sign-in-failed`, `sign-out`, `sign-out-everywhere`, `sessions-revoked`, `register`, `mfa-verified`, ... */
  @Column({ type: 'varchar', length: 40 })
  event: string;

  @Column({ name: 'user_id', type: 'varchar', length: 36, nullable: true })
  userId: string | null;

  /** The address tried, on failed sign-ins (where there may be no user). */
  @Index('idx_log_sessions_email')
  @Column({ type: 'varchar', length: 254, nullable: true })
  email: string | null;

  /** `sessions.id` the event concerns. */
  @Column({ name: 'session_id', type: 'varchar', length: 128, nullable: true })
  sessionId: string | null;

  /** How the user authenticated: `password` now; `oidc:<provider>`, `totp`, ... later. */
  @Column({ type: 'varchar', length: 40, nullable: true })
  method: string | null;

  /** Why a sign-in failed: `unknown-email`, `wrong-password`, `no-password`, `disabled`. */
  @Column({ type: 'varchar', length: 64, nullable: true })
  reason: string | null;

  @Column({ type: 'varchar', length: 45, nullable: true })
  ip: string | null;

  @Column({ name: 'user_agent', type: 'varchar', length: 512, nullable: true })
  userAgent: string | null;

  /** Anything else the event carried. */
  @Column({ type: 'simple-json', nullable: true })
  details: Record<string, any> | null; // any: TypeORM's insert typing rejects unknown

  @Index('idx_log_sessions_created_at')
  @Column({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;
}

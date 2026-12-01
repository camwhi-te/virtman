import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * Append-only history of changes to user accounts: creation, edits (email,
 * role, enabled/disabled), password changes, deletion and admin session
 * revocations. Who did it is in `actor_*` (null when it came from the CLI or
 * the user registering themselves). No foreign keys, so the history outlives
 * deleted users.
 */
@Entity('log_users')
@Index('idx_log_users_user_created', ['userId', 'createdAt'])
export class LogUser {
  @PrimaryColumn({ type: 'varchar', length: 36 })
  id: string;

  /** `created`, `updated`, `password-changed`, `sessions-revoked`, `session-revoked`, `deleted`. */
  @Column({ type: 'varchar', length: 40 })
  event: string;

  /** The account the event is about. */
  @Column({ name: 'user_id', type: 'varchar', length: 36 })
  userId: string;

  /** The account's email at the time, so the row still reads after deletion. */
  @Column({ type: 'varchar', length: 254 })
  email: string;

  @Index('idx_log_users_actor')
  @Column({ name: 'actor_id', type: 'varchar', length: 36, nullable: true })
  actorId: string | null;

  @Column({ name: 'actor_email', type: 'varchar', length: 254, nullable: true })
  actorEmail: string | null;

  /** Where it came from: `admin` (the admin area), `cli`, `register`. */
  @Column({ type: 'varchar', length: 16 })
  via: string;

  /**
   * `{ field: { from, to } }` for edits; other facts for other events
   * (`sessionId`, `reason`). Never a password or hash.
   */
  @Column({ type: 'simple-json', nullable: true })
  details: Record<string, any> | null; // any: TypeORM's insert typing rejects unknown

  @Column({ type: 'varchar', length: 45, nullable: true })
  ip: string | null;

  @Column({ name: 'user_agent', type: 'varchar', length: 512, nullable: true })
  userAgent: string | null;

  @Index('idx_log_users_created_at')
  @Column({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;
}

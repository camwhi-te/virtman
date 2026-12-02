import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * Append-only history of hosts: creation, edits, token secret changes,
 * connection tests and deletion. Who did it is in `actor_*` (null from the
 * CLI). No foreign keys, so the history outlives deleted hosts.
 */
@Entity('log_hosts')
@Index('idx_log_hosts_host_created', ['hostId', 'createdAt'])
export class LogHost {
  @PrimaryColumn({ type: 'varchar', length: 36 })
  id: string;

  /** `created`, `updated`, `secret-rotated`, `connection-tested`, `deleted`, `ip-updated` (a reservation or note on an address). */
  @Column({ type: 'varchar', length: 40 })
  event: string;

  @Column({ name: 'host_id', type: 'varchar', length: 36 })
  hostId: string;

  /** The host's name at the time, so the row still reads after deletion. */
  @Column({ name: 'host_name', type: 'varchar', length: 100 })
  hostName: string;

  @Index('idx_log_hosts_actor')
  @Column({ name: 'actor_id', type: 'varchar', length: 36, nullable: true })
  actorId: string | null;

  @Column({ name: 'actor_email', type: 'varchar', length: 254, nullable: true })
  actorEmail: string | null;

  /** `admin` (the admin area) or `cli`. */
  @Column({ type: 'varchar', length: 16 })
  via: string;

  /**
   * `{ field: { from, to } }` for edits, the check result for tests. Never
   * a token secret: a secret change is its own event with no value.
   */
  @Column({ type: 'simple-json', nullable: true })
  details: Record<string, any> | null; // any: TypeORM's insert typing rejects unknown

  @Column({ type: 'varchar', length: 45, nullable: true })
  ip: string | null;

  @Column({ name: 'user_agent', type: 'varchar', length: 512, nullable: true })
  userAgent: string | null;

  @Index('idx_log_hosts_created_at')
  @Column({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;
}

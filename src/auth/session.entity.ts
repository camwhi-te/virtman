import { Column, Entity, Index, ManyToOne, JoinColumn, PrimaryColumn, type Relation } from 'typeorm';
import { User } from '../users/user.entity.js';

/**
 * Live browser sessions, one row per signed-in browser. The row is deleted on
 * sign-out, revocation or expiry; the permanent history is in `log_sessions`.
 */
@Entity('sessions')
export class Session {
  /** SHA-256 of the cookie token. The token itself is never stored. */
  @PrimaryColumn({ type: 'varchar', length: 128 })
  id: string;

  @Index('idx_sessions_user_id')
  @Column({ name: 'user_id', type: 'varchar', length: 36 })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  @Column({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;

  /** Absolute expiry: activity never extends a session past this. */
  @Index('idx_sessions_expires_at')
  @Column({ name: 'expires_at', type: 'datetime', precision: 3 })
  expiresAt: Date;

  /** Last activity, for the idle timeout. */
  @Column({ name: 'last_active_at', type: 'datetime', precision: 3 })
  lastActiveAt: Date;

  /** Second-factor state: `pending` until a code is verified (2FA, later). */
  @Column({ type: 'varchar', length: 16, nullable: true })
  mfa: 'pending' | 'verified' | null;

  /** IP address, user agent and whatever else is recorded at sign-in. */
  @Column({ type: 'simple-json', nullable: true })
  metadata: Record<string, any> | null; // any: TypeORM's insert typing rejects unknown
}

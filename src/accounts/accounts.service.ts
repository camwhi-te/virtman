import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { PasswordHasher, SessionService, type SessionRecord } from '@nestjs/authentication';
import type { Repository } from 'typeorm';
import { SESSION_IDLE_MS } from '../auth/auth.module.js';
import { SessionLogService } from '../auth/session-log.service.js';
import { Session } from '../auth/session.entity.js';
import { mapPage, type Page } from '../common/list-query.js';
import type { LogListQuery } from '../common/log-list-query.js';
import type { PublicUser } from '../users/user.entity.js';
import { diff, UserLogService, type ChangeSource } from '../users/user-log.service.js';
import { normalizeEmail, UsersRepository, type GuardedWriteResult } from '../users/users.repository.js';
import type { CreateUser, UpdateUser, UserListQuery } from '../users/users.schemas.js';
import { UsersService } from '../users/users.service.js';
import { VmsService } from '../vms/vms.service.js';

/** A user as management screens show them: the account plus where they're signed in. */
export interface AccountView extends PublicUser {
  activeSessions: number;
  lastActiveAt: Date | null;
}

/**
 * Who is making a change. From the admin area: the admin and their session,
 * which is kept when they act on themselves. From the CLI: no actor.
 */
export interface ManagementSource extends ChangeSource {
  sessionId?: string;
}

export interface SessionView {
  id: string;
  current: boolean;
  createdAt: Date;
  lastActiveAt: Date;
  expiresAt: Date;
  ip: string | null;
  userAgent: string | null;
}

/**
 * Managing accounts: the one implementation behind the admin API and the CLI.
 * Every change is written to log_users; ended sessions also to log_sessions.
 *
 * Rules:
 * - an admin can't demote, disable or delete themselves (the CLI has no actor, so it can);
 * - nothing may leave the app without an enabled admin (checked in the write itself);
 * - disabling, a new password or deletion ends the user's sessions.
 */
@Injectable()
export class AccountsService {
  constructor(
    private readonly users: UsersRepository,
    private readonly usersService: UsersService,
    private readonly userLog: UserLogService,
    private readonly sessionLog: SessionLogService,
    private readonly sessions: SessionService,
    private readonly passwordHasher: PasswordHasher,
    private readonly vms: VmsService,
    @InjectRepository(Session) private readonly sessionRows: Repository<Session>,
  ) {}

  async list(query: UserListQuery): Promise<Page<AccountView>> {
    const page = await this.users.list(query);
    const stats = await this.sessionStats(page.items.map((u) => u.id));
    return mapPage(page, (user) => withStats(user, stats.get(user.id)));
  }

  async get(id: string): Promise<AccountView> {
    const user = await this.users.findById(id);
    if (!user) throw new NotFoundException('User not found');
    const stats = await this.sessionStats([id]);
    return withStats(user, stats.get(id));
  }

  /** By id or by email: what a person types at the CLI. */
  async find(idOrEmail: string): Promise<AccountView> {
    const user = idOrEmail.includes('@') ? await this.users.findByEmail(idOrEmail) : null;
    return this.get(user?.id ?? idOrEmail);
  }

  async create(body: CreateUser, source: ManagementSource): Promise<AccountView> {
    const user = await this.usersService.create(body, source);
    return withStats(user, undefined);
  }

  async update(id: string, body: UpdateUser, source: ManagementSource): Promise<AccountView> {
    const before = await this.get(id);
    if (id === source.actor?.id) {
      if (body.role === 'user') throw new BadRequestException("You can't remove your own admin role");
      if (body.disabled) throw new BadRequestException("You can't disable your own account");
    }

    const disabledAt =
      body.disabled === undefined ? undefined : body.disabled ? (before.disabledAt ?? new Date()) : null;
    const result = await this.users.update(id, { email: body.email, role: body.role, disabledAt });
    assertDone(result, 'disable or demote');

    const changes = diff(
      { email: before.email, role: before.role, disabled: !!before.disabledAt },
      {
        email: body.email === undefined ? undefined : normalizeEmail(body.email),
        role: body.role,
        disabled: body.disabled,
      },
    );
    if (Object.keys(changes).length) {
      await this.userLog.record({ event: 'updated', user: before, source, details: changes });
    }
    // SessionAuth already refuses a disabled user; this also clears their session list.
    if (body.disabled && !before.disabledAt) await this.endSessions(before, source, 'disabled');

    return this.get(id);
  }

  /** Sets a new password and signs the user out everywhere (except the admin's own browser). */
  async setPassword(id: string, password: string, source: ManagementSource): Promise<void> {
    const user = await this.get(id);
    if (!(await this.users.updatePasswordHash(id, await this.passwordHasher.hash(password)))) {
      throw new NotFoundException('User not found');
    }
    await this.userLog.record({ event: 'password-changed', user, source });
    await this.endSessions(user, source, 'password-changed');
  }

  async delete(id: string, source: ManagementSource): Promise<AccountView> {
    if (id === source.actor?.id) throw new BadRequestException("You can't delete your own account");
    const user = await this.get(id);
    // Their VMs stay, unassigned, each logged to log_vms (the foreign key alone would clear them silently).
    const releasedVms = await this.vms.releaseOwnedBy(user, { actor: source.actor, via: source.via === 'cli' ? 'cli' : 'admin' });
    // Sessions go with the row (ON DELETE CASCADE).
    assertDone(await this.users.delete(id), 'delete');
    await this.userLog.record({
      event: 'deleted',
      user,
      source,
      details: { role: user.role, activeSessions: user.activeSessions, ...(releasedVms ? { releasedVms } : {}) },
    });
    return user;
  }

  async listSessions(id: string, source: ManagementSource): Promise<SessionView[]> {
    await this.get(id);
    const now = Date.now();
    const sessions = await this.sessions.list(id);
    return sessions
      .filter((s) => s.expiresAt.getTime() > now)
      .sort((a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime())
      .map((s) => toSessionView(s, source.sessionId));
  }

  async revokeSession(id: string, sessionId: string, source: ManagementSource): Promise<void> {
    const user = await this.get(id);
    // Logged to log_sessions as `sign-out` by SessionLogService; log_users records who did it.
    if (!(await this.sessions.revoke(sessionId, { userId: id }))) throw new NotFoundException('Session not found');
    await this.userLog.record({ event: 'session-revoked', user, source, details: { sessionId } });
  }

  async revokeAllSessions(id: string, source: ManagementSource): Promise<void> {
    const user = await this.get(id);
    await this.endSessions(user, source, 'revoked-by-admin');
  }

  async sessionHistory(id: string, query: LogListQuery) {
    await this.get(id);
    return this.sessionLog.list(id, query);
  }

  async auditHistory(id: string, query: LogListQuery) {
    await this.get(id);
    return this.userLog.list(id, query);
  }

  /** Waits for log writes in flight (the CLI exits right after a change). */
  async flushLogs(): Promise<void> {
    await Promise.all([this.userLog.flush(), this.sessionLog.flush()]);
  }

  /**
   * Ends a user's sessions, keeping the admin's own when they act on
   * themselves. revokeAll() publishes no event, so it's logged here, in both logs.
   */
  private async endSessions(user: PublicUser, source: ManagementSource, reason: string) {
    const except = user.id === source.actor?.id ? source.sessionId : undefined;
    await this.sessions.revokeAll(user.id, { except });
    await this.sessionLog.record({
      event: 'sessions-revoked',
      userId: user.id,
      email: user.email,
      reason,
      details: { by: source.actor?.id ?? null, via: source.via, keptCurrent: !!except },
    });
    await this.userLog.record({ event: 'sessions-revoked', user, source, details: { reason } });
  }

  /** Live session count and last activity per user, in one grouped query. */
  private async sessionStats(ids: string[]): Promise<Map<string, { count: number; lastActiveAt: Date | null }>> {
    const stats = new Map<string, { count: number; lastActiveAt: Date | null }>();
    if (!ids.length) return stats;
    const now = new Date();
    const rows = await this.sessionRows
      .createQueryBuilder('session')
      .select('session.userId', 'userId')
      .addSelect('COUNT(*)', 'count')
      .addSelect('MAX(session.lastActiveAt)', 'lastActiveAt')
      .where('session.userId IN (:...ids)', { ids })
      .andWhere('session.expiresAt > :now', { now })
      .andWhere('session.lastActiveAt > :idleSince', { idleSince: new Date(now.getTime() - SESSION_IDLE_MS) })
      .groupBy('session.userId')
      .getRawMany<{ userId: string; count: number | string; lastActiveAt: Date | string | null }>();
    for (const row of rows) {
      stats.set(row.userId, { count: Number(row.count), lastActiveAt: parseDbDate(row.lastActiveAt) });
    }
    return stats;
  }
}

function withStats(user: PublicUser, stats: { count: number; lastActiveAt: Date | null } | undefined): AccountView {
  return { ...user, activeSessions: stats?.count ?? 0, lastActiveAt: stats?.lastActiveAt ?? null };
}

function assertDone(result: GuardedWriteResult, action: string) {
  if (result === 'not-found') throw new NotFoundException('User not found');
  if (result === 'last-admin') {
    throw new ConflictException(`Can't ${action} the last enabled admin: make another admin first`);
  }
}

function toSessionView(s: SessionRecord, currentSessionId: string | undefined): SessionView {
  return {
    id: s.id,
    current: s.id === currentSessionId,
    createdAt: s.createdAt,
    lastActiveAt: s.lastActiveAt,
    expiresAt: s.expiresAt,
    ip: (s.metadata?.ip as string | undefined) ?? null,
    userAgent: (s.metadata?.userAgent as string | undefined) ?? null,
  };
}

/** A raw aggregate: a Date from mysql2, a UTC `YYYY-MM-DD HH:MM:SS.SSS` string from SQLite. */
function parseDbDate(value: Date | string | null): Date | null {
  if (value === null || value instanceof Date) return value;
  return new Date(`${value.replace(' ', 'T')}Z`);
}

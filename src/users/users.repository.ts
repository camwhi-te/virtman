import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository, UpdateQueryBuilder, DeleteQueryBuilder } from 'typeorm';
import { containsPattern, mapPage, paginate, type Page } from '../common/list-query.js';
import { isUniqueViolation } from '../database/errors.js';
import { toPublicUser, User, type PublicUser, type UserRole } from './user.entity.js';
import type { UserListQuery } from './users.schemas.js';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export interface UserChanges {
  email?: string;
  role?: UserRole;
  disabledAt?: Date | null;
}

/** `last-admin`: the write would leave no enabled admin, so it wasn't made. */
export type GuardedWriteResult = 'done' | 'not-found' | 'last-admin';

const SORT_COLUMNS = {
  email: 'user.email',
  role: 'user.role',
  createdAt: 'user.createdAt',
  updatedAt: 'user.updatedAt',
} as const;

/**
 * True unless the row is the only enabled admin. Evaluated in the same
 * statement as the write, so two admins demoting each other at once can't
 * both succeed. The COUNT sits in a derived table: MySQL refuses a subquery
 * on the table being written to (error 1093), but not a materialised one, and
 * an aggregate keeps it from being merged back into the outer query.
 */
const KEEPS_AN_ADMIN = `(
  role <> 'admin' OR disabled_at IS NOT NULL OR (
    SELECT n FROM (
      SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled_at IS NULL AND id <> :id
    ) other_admins
  ) > 0
)`;

/** The only place that reads or writes password hashes. */
@Injectable()
export class UsersRepository {
  constructor(@InjectRepository(User) private readonly users: Repository<User>) {}

  /** Creates a user; 409 when the email is taken (decided by the unique index, not a lookup). */
  async create(input: { email: string; passwordHash: string | null; role: UserRole }): Promise<PublicUser> {
    const now = new Date();
    const user = this.users.create({
      id: randomUUID(),
      email: normalizeEmail(input.email),
      passwordHash: input.passwordHash,
      role: input.role,
      emailVerifiedAt: null,
      disabledAt: null,
      createdAt: now,
      updatedAt: now,
    });
    try {
      await this.users.insert(user);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException('Email already registered');
      throw error;
    }
    return toPublicUser(user);
  }

  async findById(id: string): Promise<PublicUser | null> {
    const user = await this.users.findOneBy({ id });
    return user ? toPublicUser(user) : null;
  }

  async findByEmail(email: string): Promise<PublicUser | null> {
    const user = await this.users.findOneBy({ email: normalizeEmail(email) });
    return user ? toPublicUser(user) : null;
  }

  /** The user and their password hash, for sign-in only. */
  async findCredentials(email: string): Promise<{ user: PublicUser; passwordHash: string | null } | null> {
    const user = await this.users
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.email = :email', { email: normalizeEmail(email) })
      .getOne();
    return user ? { user: toPublicUser(user), passwordHash: user.passwordHash } : null;
  }

  async updatePasswordHash(id: string, passwordHash: string): Promise<boolean> {
    const result = await this.users.update({ id }, { passwordHash, updatedAt: new Date() });
    return (result.affected ?? 0) > 0;
  }

  async countActiveAdmins(): Promise<number> {
    return this.users
      .createQueryBuilder('user')
      .where("user.role = 'admin'")
      .andWhere('user.disabledAt IS NULL')
      .getCount();
  }

  async list(query: UserListQuery): Promise<Page<PublicUser>> {
    const qb = this.users.createQueryBuilder('user');
    if (query.search) {
      // Emails are stored lowercased.
      qb.andWhere("user.email LIKE :search ESCAPE '!'", { search: containsPattern(query.search.toLowerCase()) });
    }
    if (query.role) qb.andWhere('user.role = :role', { role: query.role });
    if (query.status === 'active') qb.andWhere('user.disabledAt IS NULL');
    if (query.status === 'disabled') qb.andWhere('user.disabledAt IS NOT NULL');
    return mapPage(await paginate(qb, query, SORT_COLUMNS, 'user.id'), toPublicUser);
  }

  /**
   * Changes email, role or disabled state. Refuses (`last-admin`) a change
   * that would take the last enabled admin's access away; 409 on a taken email.
   */
  async update(id: string, changes: UserChanges): Promise<GuardedWriteResult> {
    const removesAdmin = changes.role === 'user' || !!changes.disabledAt;
    const set: Partial<User> = { updatedAt: new Date() };
    if (changes.email !== undefined) set.email = normalizeEmail(changes.email);
    if (changes.role !== undefined) set.role = changes.role;
    if (changes.disabledAt !== undefined) set.disabledAt = changes.disabledAt;

    const qb = this.users.createQueryBuilder().update(User).set(set).where('id = :id', { id });
    try {
      return await this.guarded(id, qb, removesAdmin);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException('Email already registered');
      throw error;
    }
  }

  /** Deletes a user (their sessions go with them); refuses to delete the last enabled admin. */
  async delete(id: string): Promise<GuardedWriteResult> {
    const qb = this.users.createQueryBuilder().delete().from(User).where('id = :id', { id });
    return this.guarded(id, qb, true);
  }

  private async guarded(
    id: string,
    qb: UpdateQueryBuilder<User> | DeleteQueryBuilder<User>,
    keepAnAdmin: boolean,
  ): Promise<GuardedWriteResult> {
    if (keepAnAdmin) qb.andWhere(KEEPS_AN_ADMIN, { id });
    const result = await qb.execute();
    if ((result.affected ?? 0) > 0) return 'done';
    return (await this.users.existsBy({ id })) ? 'last-admin' : 'not-found';
  }
}

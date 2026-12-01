import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { isUniqueViolation } from '../database/errors.js';
import { toPublicUser, User, type PublicUser } from './user.entity.js';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** The only place that reads or writes password hashes. */
@Injectable()
export class UsersRepository {
  constructor(@InjectRepository(User) private readonly users: Repository<User>) {}

  /** Creates a user; 409 when the email is taken (decided by the unique index, not a lookup). */
  async create(email: string, passwordHash: string | null): Promise<PublicUser> {
    const now = new Date();
    const user = this.users.create({
      id: randomUUID(),
      email: normalizeEmail(email),
      passwordHash,
      emailVerifiedAt: null,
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

  /** The user and their password hash, for sign-in only. */
  async findCredentials(
    email: string,
  ): Promise<{ user: PublicUser; passwordHash: string | null } | null> {
    const user = await this.users
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.email = :email', { email: normalizeEmail(email) })
      .getOne();
    return user ? { user: toPublicUser(user), passwordHash: user.passwordHash } : null;
  }

  async updatePasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.users.update({ id }, { passwordHash, updatedAt: new Date() });
  }
}

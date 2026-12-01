import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { AuthenticationStorage, type SessionRecord, type SessionStore } from '@nestjs/authentication';
import { LessThan, type Repository } from 'typeorm';
import { Session } from './session.entity.js';

/**
 * Keeps @nestjs/authentication's sessions in the `sessions` table.
 * Rules for each method are on the `SessionStore` interface; the contract
 * suite in typeorm-session.store.spec.ts checks them.
 */
@Injectable()
export class TypeOrmSessionStore implements SessionStore {
  constructor(
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ sessions: this });
  }

  async getSession(id: string): Promise<SessionRecord | undefined> {
    const row = await this.sessions.findOneBy({ id });
    return row ? toRecord(row) : undefined;
  }

  async createSession(record: SessionRecord): Promise<void> {
    // Keep the table bounded: drop sessions past their absolute expiry.
    await this.sessions.delete({ expiresAt: LessThan(record.createdAt) });
    await this.sessions.insert({
      id: record.id,
      userId: record.userId,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
      lastActiveAt: record.lastActiveAt,
      mfa: record.mfa ?? null,
      metadata: (record.metadata ?? null) as Session['metadata'],
    });
  }

  async touchSession(id: string, lastActiveAt: Date): Promise<void> {
    // One conditional write: never revives a deleted session, only moves forward.
    await this.sessions.update({ id, lastActiveAt: LessThan(lastActiveAt) }, { lastActiveAt });
  }

  async deleteSession(id: string): Promise<boolean> {
    const result = await this.sessions.delete({ id });
    return (result.affected ?? 0) > 0;
  }

  async listUserSessions(userId: string): Promise<SessionRecord[]> {
    const rows = await this.sessions.findBy({ userId });
    return rows.map(toRecord);
  }

  async deleteUserSessions(userId: string): Promise<void> {
    await this.sessions.delete({ userId });
  }
}

function toRecord(row: Session): SessionRecord {
  const record: SessionRecord = {
    id: row.id,
    userId: row.userId,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    lastActiveAt: row.lastActiveAt,
  };
  // Optional fields come back absent, never null.
  if (row.mfa) record.mfa = row.mfa;
  if (row.metadata) record.metadata = row.metadata;
  return record;
}

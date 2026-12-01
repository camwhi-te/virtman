import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentSession, CurrentUser, type SessionRecord } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { sessionIdSchema } from '../../auth/auth.schemas.js';
import { logListQuerySchema, type LogListQuery } from '../../common/log-list-query.js';
import type { PublicUser } from '../../users/user.entity.js';
import {
  createUserSchema,
  setPasswordSchema,
  updateUserSchema,
  userIdSchema,
  userListQuerySchema,
  type CreateUser,
  type SetPassword,
  type UpdateUser,
  type UserListQuery,
} from '../../users/users.schemas.js';
import { AdminPolicy } from '../admin.policy.js';
import { AccountsService, type ManagementSource } from '../../accounts/accounts.service.js';

const idParam = { schema: userIdSchema };

@Can(AdminPolicy, 'administer')
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly service: AccountsService) {}

  /** `?page&pageSize&sort=email|role|createdAt|updatedAt&order&search&role&status=active|disabled` */
  @Get()
  list(@Query({ schema: userListQuerySchema }) query: UserListQuery) {
    return this.service.list(query);
  }

  @Post()
  async create(
    @Body({ schema: createUserSchema }) body: CreateUser,
    @CurrentUser() user: PublicUser,
    @CurrentSession() session: SessionRecord,
  ) {
    return { user: await this.service.create(body, actor(user, session)) };
  }

  @Get(':id')
  async get(@Param('id', idParam) id: string) {
    return { user: await this.service.get(id) };
  }

  /** Email, role, and `disabled`. */
  @Patch(':id')
  async update(
    @Param('id', idParam) id: string,
    @Body({ schema: updateUserSchema }) body: UpdateUser,
    @CurrentUser() user: PublicUser,
    @CurrentSession() session: SessionRecord,
  ) {
    return { user: await this.service.update(id, body, actor(user, session)) };
  }

  @Delete(':id')
  @HttpCode(204)
  async delete(
    @Param('id', idParam) id: string,
    @CurrentUser() user: PublicUser,
    @CurrentSession() session: SessionRecord,
  ) {
    await this.service.delete(id, actor(user, session));
  }

  /** Sets a new password; the user is signed out everywhere. */
  @Put(':id/password')
  @HttpCode(204)
  async setPassword(
    @Param('id', idParam) id: string,
    @Body({ schema: setPasswordSchema }) body: SetPassword,
    @CurrentUser() user: PublicUser,
    @CurrentSession() session: SessionRecord,
  ) {
    await this.service.setPassword(id, body.password, actor(user, session));
  }

  @Get(':id/sessions')
  async sessions(
    @Param('id', idParam) id: string,
    @CurrentUser() user: PublicUser,
    @CurrentSession() session: SessionRecord,
  ) {
    return { sessions: await this.service.listSessions(id, actor(user, session)) };
  }

  @Delete(':id/sessions')
  @HttpCode(204)
  async revokeAllSessions(
    @Param('id', idParam) id: string,
    @CurrentUser() user: PublicUser,
    @CurrentSession() session: SessionRecord,
  ) {
    await this.service.revokeAllSessions(id, actor(user, session));
  }

  @Delete(':id/sessions/:sessionId')
  @HttpCode(204)
  async revokeSession(
    @Param('id', idParam) id: string,
    @Param('sessionId', { schema: sessionIdSchema }) sessionId: string,
    @CurrentUser() user: PublicUser,
    @CurrentSession() session: SessionRecord,
  ) {
    await this.service.revokeSession(id, sessionId, actor(user, session));
  }

  /** log_sessions for the user: `?page&pageSize&sort=createdAt|event&order&event&search` */
  @Get(':id/session-log')
  sessionLog(@Param('id', idParam) id: string, @Query({ schema: logListQuerySchema }) query: LogListQuery) {
    return this.service.sessionHistory(id, query);
  }

  /** log_users for the user: same query as the session log. */
  @Get(':id/audit-log')
  auditLog(@Param('id', idParam) id: string, @Query({ schema: logListQuerySchema }) query: LogListQuery) {
    return this.service.auditHistory(id, query);
  }
}

/** The admin making the request; their own session is kept when they act on themselves. */
function actor(user: PublicUser, session: SessionRecord): ManagementSource {
  return { actor: { id: user.id, email: user.email }, via: 'admin', sessionId: session.id };
}

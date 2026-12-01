import { HttpException } from '@nestjs/common';
import type { z } from 'zod';
import type { AccountsService, AccountView, ManagementSource } from '../accounts/accounts.service.js';
import type { UserRole } from '../users/user.entity.js';
import { emailSchema, newPasswordSchema, userListQuerySchema, type UpdateUser } from '../users/users.schemas.js';
import type { UsersService } from '../users/users.service.js';
import { parseYesNo, type Prompter } from './prompt.js';

/** Changes made from the CLI have no actor: whoever runs it has the database already. */
const CLI: ManagementSource = { actor: null, via: 'cli' };

export interface CommandIo {
  prompter: Prompter;
  print: (line: string) => void;
}

export interface UserServices {
  accounts: AccountsService;
  users: UsersService;
}

/** A failure to report as a message, without a stack trace. */
export class CliError extends Error {}
class RetryableError extends Error {}

// ---------------------------------------------------------------- user:create

/**
 * The role for a new user: admin when there's no enabled admin yet (the
 * first account, or every admin disabled or deleted), otherwise the flag,
 * otherwise the answer to a question.
 */
export async function chooseRole(
  hasActiveAdmin: boolean,
  flag: boolean | undefined,
  io: CommandIo,
): Promise<UserRole> {
  if (!hasActiveAdmin) {
    io.print('There is no admin yet, so this user will be an admin.');
    return 'admin';
  }
  if (flag !== undefined) return flag ? 'admin' : 'user';
  const admin = await askYesNo(io, 'Make this user an admin? [y/N] ', false);
  return admin ? 'admin' : 'user';
}

export async function createUser(
  services: UserServices,
  options: { email?: string; admin?: boolean },
  io: CommandIo,
): Promise<void> {
  const email = options.email
    ? parseOrThrow(emailSchema, options.email, 'email')
    : await askValid(io, emailSchema, () => io.prompter.ask('Email: '));
  const password = await askNewPassword(io);
  const role = await chooseRole(await services.users.hasActiveAdmin(), options.admin, io);

  const user = await services.accounts.create({ email, password, role }, CLI);
  io.print(`Created ${user.role} ${user.email} (${user.id}).`);
}

// ------------------------------------------------------------------ user:list

export async function listUsers(
  services: UserServices,
  options: Record<string, string | undefined>,
  io: CommandIo,
): Promise<void> {
  const parsed = userListQuerySchema.safeParse({
    search: options.search,
    role: options.role,
    status: options.status,
    sort: options.sort,
    order: options.order,
    page: options.page,
    pageSize: options['page-size'],
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new CliError(`Invalid --${String(issue?.path[0] ?? 'option')}: ${issue?.message}`);
  }
  const page = await services.accounts.list(parsed.data);
  if (!page.items.length) {
    io.print(page.total ? `Page ${page.page} is past the last page (${page.totalPages}).` : 'No users found.');
    return;
  }
  printTable(
    io,
    ['ID', 'EMAIL', 'ROLE', 'STATUS', 'SESSIONS', 'CREATED'],
    page.items.map((u) => [u.id, u.email, u.role, status(u), String(u.activeSessions), isoMinute(u.createdAt)]),
  );
  io.print(`\nPage ${page.page} of ${page.totalPages} · ${page.total} user${page.total === 1 ? '' : 's'}`);
}

// ------------------------------------------------------------------ user:show

export async function showUser(services: UserServices, idOrEmail: string | undefined, io: CommandIo) {
  const user = await services.accounts.find(required(idOrEmail, 'a user id or email'));
  const rows: [string, string][] = [
    ['ID', user.id],
    ['Email', user.email],
    ['Role', user.role],
    ['Status', user.disabledAt ? `disabled ${isoMinute(user.disabledAt)}` : 'active'],
    ['Created', isoMinute(user.createdAt)],
    ['Updated', isoMinute(user.updatedAt)],
    ['Last active', user.lastActiveAt ? isoMinute(user.lastActiveAt) : 'never'],
  ];
  const width = Math.max(...rows.map(([k]) => k.length));
  for (const [k, v] of rows) io.print(`${k.padEnd(width)}  ${v}`);

  const sessions = await services.accounts.listSessions(user.id, CLI);
  io.print(`\nActive sessions (${sessions.length})`);
  if (sessions.length) {
    printTable(
      io,
      ['SIGNED IN', 'LAST ACTIVE', 'IP', 'USER AGENT'],
      sessions.map((s) => [isoMinute(s.createdAt), isoMinute(s.lastActiveAt), s.ip ?? '-', truncate(s.userAgent ?? '-', 60)]),
    );
  }
}

// ---------------------------------------------------------------- user:update

export interface UpdateOptions {
  email?: string;
  admin?: boolean;
  disable?: boolean;
  enable?: boolean;
  password?: boolean;
}

export async function updateUser(
  services: UserServices,
  idOrEmail: string | undefined,
  options: UpdateOptions,
  io: CommandIo,
): Promise<void> {
  const user = await services.accounts.find(required(idOrEmail, 'a user id or email'));
  if (options.disable && options.enable) throw new CliError('Pass --disable or --enable, not both.');

  const changes: UpdateUser = {};
  if (options.email !== undefined) changes.email = parseOrThrow(emailSchema, options.email, 'email');
  if (options.admin !== undefined) changes.role = options.admin ? 'admin' : 'user';
  if (options.disable) changes.disabled = true;
  if (options.enable) changes.disabled = false;
  if (!Object.keys(changes).length && !options.password) {
    throw new CliError('Nothing to change: pass --email, --admin/--no-admin, --disable/--enable or --password.');
  }

  // Ask before changing anything, so a mistyped password leaves the user as they were.
  const password = options.password ? await askNewPassword(io) : undefined;

  let updated: AccountView = user;
  if (Object.keys(changes).length) updated = await services.accounts.update(user.id, changes, CLI);
  if (password) await services.accounts.setPassword(user.id, password, CLI);

  io.print(`Updated ${updated.email}: ${updated.role}, ${status(updated)}.`);
  if (password) io.print('Password changed; the user was signed out everywhere.');
  else if (changes.disabled && !user.disabledAt) io.print('The user was signed out everywhere.');
}

// ---------------------------------------------------------------- user:delete

export async function deleteUser(
  services: UserServices,
  idOrEmail: string | undefined,
  options: { yes?: boolean },
  io: CommandIo,
): Promise<void> {
  const user = await services.accounts.find(required(idOrEmail, 'a user id or email'));
  if (!options.yes) {
    if (!io.prompter.interactive) throw new CliError('Pass --yes to delete without a terminal to confirm on.');
    const sure = await askYesNo(io, `Delete ${user.role} ${user.email}? This can't be undone. [y/N] `, false);
    if (!sure) {
      io.print('Nothing deleted.');
      return;
    }
  }
  await services.accounts.delete(user.id, CLI);
  io.print(`Deleted ${user.email}.`);
}

// -------------------------------------------------------------------- helpers

/** Nest's HTTP errors from the services (404, 409, 400) are messages for the CLI user. */
export function toCliError(error: unknown): unknown {
  return error instanceof HttpException ? new CliError(error.message) : error;
}

function required(value: string | undefined, what: string): string {
  if (!value) throw new CliError(`Give ${what}.`);
  return value;
}

function status(user: Pick<AccountView, 'disabledAt'>): string {
  return user.disabledAt ? 'disabled' : 'active';
}

const isoMinute = (date: Date) => `${date.toISOString().slice(0, 16).replace('T', ' ')}Z`;
const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function printTable(io: CommandIo, head: string[], rows: string[][]) {
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd();
  io.print(line(head));
  for (const row of rows) io.print(line(row));
}

function parseOrThrow<S extends z.ZodType>(schema: S, value: unknown, name: string): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw new CliError(`Invalid ${name}: ${result.error.issues[0]?.message}`);
  return result.data;
}

async function askYesNo(io: CommandIo, question: string, fallback: boolean): Promise<boolean> {
  for (;;) {
    const answer = parseYesNo(await io.prompter.ask(question), fallback);
    if (answer !== null) return answer;
    if (!io.prompter.interactive) throw new CliError(`Answer y or n to "${question.replace(/ \[.*$/, '')}"`);
    io.print('Answer y or n.');
  }
}

function askNewPassword(io: CommandIo): Promise<string> {
  return askValid(io, newPasswordSchema, async () => {
    const first = await io.prompter.askHidden('Password (at least 12 characters): ');
    if (!newPasswordSchema.safeParse(first).success) return first; // askValid reports it
    const again = await io.prompter.askHidden('Repeat the password: ');
    if (again !== first) throw new RetryableError("The passwords don't match.");
    return first;
  });
}

/** Asks until the answer is valid on a terminal; fails at once on piped input. */
async function askValid<S extends z.ZodType>(io: CommandIo, schema: S, ask: () => Promise<unknown>): Promise<z.infer<S>> {
  for (;;) {
    let message: string;
    try {
      const result = schema.safeParse(await ask());
      if (result.success) return result.data;
      message = result.error.issues[0]?.message ?? 'Invalid value';
    } catch (error) {
      if (!(error instanceof RetryableError)) throw error;
      message = error.message;
    }
    if (!io.prompter.interactive) throw new CliError(message);
    io.print(message);
  }
}

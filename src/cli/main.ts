/**
 * virtman's command line, run on Node from the build (`bun run cli --help`).
 * Uses the same .env (and database) as the app; pending migrations run first.
 */
import 'reflect-metadata';
import { parseArgs } from 'node:util';
import { NestFactory } from '@nestjs/core';
import { AccountsService } from '../accounts/accounts.service.js';
import { UsersService } from '../users/users.service.js';
import { CliModule } from './cli.module.js';
import { createPrompter } from './prompt.js';
import {
  CliError,
  createUser,
  deleteUser,
  listUsers,
  showUser,
  toCliError,
  updateUser,
  type CommandIo,
  type UserServices,
} from './user.commands.js';

const USAGE = `Usage: bun run cli <command> [arguments] [options]

Commands:
  user:create                 Create a user. The first one (whenever no enabled admin
                              exists) is an admin automatically; after that you're asked.
      --email <email>         Asked when absent
      --admin | --no-admin    Skip the question

  user:list                   List users
      --search <text>         Part of an email
      --role admin|user
      --status active|disabled
      --sort email|role|createdAt|updatedAt   (default createdAt)
      --order asc|desc        (default desc)
      --page <n>  --page-size <n>             (default 1, 25; at most 100)

  user:show <id|email>        A user's details and active sessions

  user:update <id|email>      Change a user
      --email <email>         A new email
      --admin | --no-admin    Grant or remove the admin role
      --disable | --enable    Disabling signs the user out everywhere
      --password              Set a new password (asked for); signs them out everywhere

  user:delete <id|email>      Delete a user and their sessions (history stays in log_*)
      -y, --yes               Don't ask to confirm

  -h, --help                  Show this help

Nothing may leave virtman without an enabled admin: demoting, disabling or deleting
the last one is refused.

Examples:
  bun run cli user:create --email ops@example.com --admin
  bun run cli user:list --role admin --sort email --order asc
  bun run cli user:update bob@example.com --disable
  printf '%s\\n' a@b.c "$PW" "$PW" | bun run cli user:create --no-admin
`;

type Command = (services: UserServices, io: CommandIo) => Promise<void>;

function route(argv: string[]): Command | number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    allowNegative: true,
    options: {
      email: { type: 'string' },
      admin: { type: 'boolean' },
      disable: { type: 'boolean' },
      enable: { type: 'boolean' },
      password: { type: 'boolean' },
      yes: { type: 'boolean', short: 'y' },
      search: { type: 'string' },
      role: { type: 'string' },
      status: { type: 'string' },
      sort: { type: 'string' },
      order: { type: 'string' },
      page: { type: 'string' },
      'page-size': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, target, ...extra] = positionals;
  if (values.help || !command) {
    process.stdout.write(USAGE);
    return command || values.help ? 0 : 1;
  }
  if (extra.length) throw new CliError(`Unexpected argument: ${extra[0]}`);

  switch (command) {
    case 'user:create':
      return (s, io) => createUser(s, { email: values.email, admin: values.admin }, io);
    case 'user:list':
      return (s, io) => listUsers(s, values as Record<string, string | undefined>, io);
    case 'user:show':
      return (s, io) => showUser(s, target, io);
    case 'user:update':
      return (s, io) => updateUser(s, target, values, io);
    case 'user:delete':
      return (s, io) => deleteUser(s, target, { yes: values.yes }, io);
    default:
      process.stderr.write(`Unknown command: ${command}\n\n${USAGE}`);
      return 1;
  }
}

async function main(argv: string[]): Promise<number> {
  const command = route(argv);
  if (typeof command === 'number') return command;

  const app = await NestFactory.createApplicationContext(CliModule, { logger: ['error', 'warn'] });
  const prompter = createPrompter();
  const accounts = app.get(AccountsService);
  try {
    await command(
      { accounts, users: app.get(UsersService) },
      { prompter, print: (line) => process.stdout.write(`${line}\n`) },
    );
    return 0;
  } catch (error) {
    throw toCliError(error);
  } finally {
    prompter.close();
    await accounts.flushLogs();
    await app.close();
  }
}

process.exitCode = await main(process.argv.slice(2)).catch((error: unknown) => {
  if (error instanceof CliError || (error instanceof TypeError && 'code' in error)) {
    // CliError, and parseArgs' own errors (unknown option, missing value).
    process.stderr.write(`${error.message}\n`);
  } else {
    process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  }
  return 1;
});

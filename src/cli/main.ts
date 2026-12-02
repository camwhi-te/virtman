/**
 * virtman's command line, run on Node from the build (`bun run cli --help`).
 * Uses the same .env (and database) as the app; pending migrations run first.
 */
import 'reflect-metadata';
import { parseArgs } from 'node:util';
import { NestFactory } from '@nestjs/core';
import { AccountsService } from '../accounts/accounts.service.js';
import { HostsService } from '../hosts/hosts.service.js';
import { HostNetworkService } from '../hosts/network/host-network.service.js';
import { UsersService } from '../users/users.service.js';
import { CliModule } from './cli.module.js';
import {
  addHost,
  deleteHost,
  listHosts,
  showCertificate,
  showHost,
  testHost,
  updateHost,
  type HostServices,
} from './host.commands.js';
import { listIps, showNetwork, updateIp, type NetworkServices } from './network.commands.js';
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

  host:add                    Add a Proxmox host (one node). The connection is checked first;
                              the token secret comes from --from or is asked for, never a flag.
      --from <file.json>      Details from scripts/pve-enroll.sh, run on the node
                              (flags override its values; --tag adds to its tags)
      --name <name>  --url <host[:port]>  --token-id <user@realm!name>   Asked when absent
      --fingerprint <sha256>  Pin the API's certificate (Proxmox's own is self-signed)
      --tag <tag>             Repeat for several
      --notes <text>
      --disable               Add it disabled
      --force                 Save even if the connection check fails

  host:list                   List hosts
      --search <text>         Part of the name, URL or node name
      --tag <tag>
      --status enabled|disabled
      --health ok|failing|unchecked
      --sort name|url|createdAt|updatedAt|lastCheckAt   (default name)
      --order asc|desc        (default asc)
      --page <n>  --page-size <n>

  host:show <name|id>         A host's details
  host:test <name|id>         Check the connection now (exits 1 if it fails)
  host:cert <host[:port]>     Show the certificate an address presents, to pin it

  host:update <name|id>       Change a host; a change to how it's reached is checked first
      --name  --url  --token-id  --fingerprint  --notes
      --secret                Set a new token secret (asked for)
      --unpin                 Stop pinning; the certificate must then be CA-trusted
      --tag <tag>             Replaces all tags; repeat for several, --tag '' for none
      --enable | --disable
      --force                 Save even if the connection check fails

  host:delete <name|id>       Remove a host from virtman (the Proxmox node isn't touched)
      -y, --yes               Don't ask to confirm

  host:network <name|id>      The node's network as read from Proxmox: interfaces, subnets,
                              guests and their addresses (scans first if it never has)
      --scan                  Read it from Proxmox again now

  host:ips <name|id>          Every IPv4 address in the host's subnets and what uses it
      --subnet <cidr>         One subnet
      --status free|used|reserved|conflict|noted
      --search <text>         Part of an address, a guest's name or id, or a note
      --order asc|desc  --page <n>  --page-size <n>   (default 100)

  host:ip <name|id> <address> Virtman's own record of an address (the node isn't changed)
      --reserve | --release   Keep it off new VMs, or not
      --note <text>           A note; --note '' removes it

  -h, --help                  Show this help

Nothing may leave virtman without an enabled admin: demoting, disabling or deleting
the last one is refused.

Examples:
  bun run cli user:create --email ops@example.com --admin
  bun run cli user:list --role admin --sort email --order asc
  bun run cli user:update bob@example.com --disable
  printf '%s\\n' a@b.c "$PW" "$PW" | bun run cli user:create --no-admin
  bun run cli host:add --name pve1 --url pve1.lan --token-id 'root@pam!virtman' --tag prod
  bun run cli host:add --from virtman-pve1.json
  bun run cli host:list --tag prod --health failing
`;

type Command = (services: UserServices & HostServices & NetworkServices, io: CommandIo) => Promise<void>;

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
      name: { type: 'string' },
      url: { type: 'string' },
      'token-id': { type: 'string' },
      secret: { type: 'boolean' },
      fingerprint: { type: 'string' },
      unpin: { type: 'boolean' },
      tag: { type: 'string', multiple: true },
      notes: { type: 'string' },
      note: { type: 'string' },
      health: { type: 'string' },
      force: { type: 'boolean' },
      from: { type: 'string' },
      scan: { type: 'boolean' },
      subnet: { type: 'string' },
      reserve: { type: 'boolean' },
      release: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, target, ...extra] = positionals;
  if (values.help || !command) {
    process.stdout.write(USAGE);
    return command || values.help ? 0 : 1;
  }
  // host:ip takes a second argument, the address.
  const [second, ...more] = extra;
  if (command === 'host:ip' ? more.length : extra.length) throw new CliError(`Unexpected argument: ${(command === 'host:ip' ? more : extra)[0]}`);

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
    case 'host:add':
      return (s, io) => addHost(s, values, io);
    case 'host:list':
      return (s, io) => listHosts(s, { ...values, tag: values.tag?.at(-1) } as unknown as Record<string, string | undefined>, io);
    case 'host:show':
      return (s, io) => showHost(s, target, io);
    case 'host:test':
      return (s, io) => testHost(s, target, io);
    case 'host:cert':
      return (s, io) => showCertificate(s, target, io);
    case 'host:update':
      return (s, io) => updateHost(s, target, { ...values, tag: values.tag?.filter(Boolean) }, io);
    case 'host:delete':
      return (s, io) => deleteHost(s, target, { yes: values.yes }, io);
    case 'host:network':
      return (s, io) => showNetwork(s, target, { scan: values.scan }, io);
    case 'host:ips':
      return (s, io) => listIps(s, target, { ...values, tag: undefined } as unknown as Record<string, string | undefined>, io);
    case 'host:ip':
      return (s, io) => updateIp(s, target, second, values, io);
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
  const hosts = app.get(HostsService);
  try {
    await command(
      { accounts, users: app.get(UsersService), hosts, network: app.get(HostNetworkService) },
      { prompter, print: (line) => process.stdout.write(`${line}\n`) },
    );
    return 0;
  } catch (error) {
    throw toCliError(error);
  } finally {
    prompter.close();
    await Promise.all([accounts.flushLogs(), hosts.flushLogs()]);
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

import { readFile } from 'node:fs/promises';
import { UnprocessableEntityException } from '@nestjs/common';
import type { z } from 'zod';
import type { HostChangeSource } from '../hosts/host-log.service.js';
import {
  fingerprintSchema,
  hostEnrolmentSchema,
  hostListQuerySchema,
  hostNameSchema,
  hostUrlSchema,
  tagsSchema,
  tokenIdSchema,
  tokenSecretSchema,
  type UpdateHost,
} from '../hosts/hosts.schemas.js';
import type { CheckResult, HostsService, HostView } from '../hosts/hosts.service.js';
import { parseYesNo } from './prompt.js';
import { CliError, type CommandIo } from './user.commands.js';

/** Changes made from the CLI have no actor: whoever runs it has the database already. */
const CLI: HostChangeSource = { actor: null, via: 'cli' };

export interface HostServices {
  hosts: HostsService;
}

export interface HostOptions {
  name?: string;
  url?: string;
  'token-id'?: string;
  secret?: boolean;
  fingerprint?: string;
  unpin?: boolean;
  tag?: string[];
  notes?: string;
  enable?: boolean;
  disable?: boolean;
  force?: boolean;
  yes?: boolean;
  /** A JSON file from scripts/pve-enroll.sh. */
  from?: string;
}

// ------------------------------------------------------------------- host:add

/**
 * Adds a host: name, URL and token ID from flags (asked when absent), the
 * secret always asked (hidden), never a flag, so it stays out of shell history.
 * The connection is checked first; on a terminal an untrusted certificate can
 * be pinned on the spot.
 */
export async function addHost(services: HostServices, options: HostOptions, io: CommandIo): Promise<void> {
  if (options.enable && options.disable) throw new CliError('Pass --enable or --disable, not both.');
  const file = options.from ? await readEnrolment(options.from) : null;

  const name = await valueOrAsk(io, hostNameSchema, options.name ?? file?.name, 'name', 'Name: ');
  const url = await valueOrAsk(io, hostUrlSchema, options.url ?? file?.url, 'url', 'API address (e.g. pve1.example.com:8006): ');
  const tokenId = await valueOrAsk(
    io,
    tokenIdSchema,
    options['token-id'] ?? file?.tokenId,
    'token-id',
    'Token ID (user@realm!name): ',
  );
  const tokenSecret = file?.tokenSecret ?? (await askSecret(io));
  let fingerprint =
    options.fingerprint !== undefined
      ? parseOrThrow(fingerprintSchema, options.fingerprint, 'fingerprint')
      : (file?.fingerprint ?? null);
  const tags = parseOrThrow(tagsSchema, [...(file?.tags ?? []), ...(options.tag ?? [])], 'tag');
  const notes = options.notes !== undefined ? options.notes.trim() || null : (file?.notes ?? null);

  for (;;) {
    try {
      const { host, check } = await services.hosts.create(
        { name, url, tokenId, tokenSecret, fingerprint, tags, enabled: !options.disable, notes, force: !!options.force },
        CLI,
      );
      io.print(`Added ${host.name} (${host.id}).`);
      printCheck(io, check);
      return;
    } catch (error) {
      const check = failedCheck(error);
      if (!check) throw error;
      const pinned = await offerToPin(io, check, url);
      if (pinned) {
        fingerprint = pinned;
        continue;
      }
      throw new CliError(`${check.message}.\nNothing saved. Pass --force to save it anyway.`);
    }
  }
}

// ------------------------------------------------------------------ host:list

export async function listHosts(
  services: HostServices,
  options: Record<string, string | undefined>,
  io: CommandIo,
): Promise<void> {
  const parsed = hostListQuerySchema.safeParse({
    search: options.search,
    tag: options.tag,
    status: options.status,
    health: options.health,
    sort: options.sort,
    order: options.order,
    page: options.page,
    pageSize: options['page-size'],
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new CliError(`Invalid --${String(issue?.path[0] ?? 'option')}: ${issue?.message}`);
  }
  const page = await services.hosts.list(parsed.data);
  if (!page.items.length) {
    io.print(page.total ? `Page ${page.page} is past the last page (${page.totalPages}).` : 'No hosts found.');
    return;
  }
  printTable(
    io,
    ['NAME', 'URL', 'NODE', 'VERSION', 'STATUS', 'CHECK', 'TAGS'],
    page.items.map((h) => [
      h.name,
      h.url,
      h.nodeName ?? '-',
      h.pveVersion ?? '-',
      h.enabled ? 'enabled' : 'disabled',
      health(h),
      h.tags.join(',') || '-',
    ]),
  );
  io.print(`\nPage ${page.page} of ${page.totalPages} · ${page.total} host${page.total === 1 ? '' : 's'}`);
}

// ------------------------------------------------------------------ host:show

export async function showHost(services: HostServices, idOrName: string | undefined, io: CommandIo) {
  const host = await services.hosts.find(required(idOrName, 'a host name or id'));
  const rows: [string, string][] = [
    ['ID', host.id],
    ['Name', host.name],
    ['URL', host.url],
    ['Token ID', host.tokenId],
    ['Token secret', 'set (never shown)'],
    ['Certificate', host.fingerprint ? `pinned ${host.fingerprint}` : 'must be CA-trusted'],
    ['Status', host.enabled ? 'enabled' : 'disabled'],
    ['Tags', host.tags.join(', ') || '-'],
    ['Node', host.nodeName ?? '-'],
    ['Cluster', host.clusterName ?? '-'],
    ['Proxmox VE', host.pveVersion ?? '-'],
    ['Last check', host.lastCheckAt ? `${health(host)} ${isoMinute(host.lastCheckAt)}` : 'never'],
    ...(host.lastCheckOk === false ? [['Check error', host.lastCheckError ?? '-'] as [string, string]] : []),
    ['Notes', host.notes ?? '-'],
    ['Created', isoMinute(host.createdAt)],
    ['Updated', isoMinute(host.updatedAt)],
  ];
  const width = Math.max(...rows.map(([k]) => k.length));
  for (const [k, v] of rows) io.print(`${k.padEnd(width)}  ${v}`);
}

// ---------------------------------------------------------------- host:update

export async function updateHost(
  services: HostServices,
  idOrName: string | undefined,
  options: HostOptions,
  io: CommandIo,
): Promise<void> {
  const host = await services.hosts.find(required(idOrName, 'a host name or id'));
  if (options.enable && options.disable) throw new CliError('Pass --enable or --disable, not both.');
  if (options.unpin && options.fingerprint !== undefined) throw new CliError('Pass --fingerprint or --unpin, not both.');

  const changes: UpdateHost = { force: !!options.force };
  if (options.name !== undefined) changes.name = parseOrThrow(hostNameSchema, options.name, 'name');
  if (options.url !== undefined) changes.url = parseOrThrow(hostUrlSchema, options.url, 'url');
  if (options['token-id'] !== undefined) changes.tokenId = parseOrThrow(tokenIdSchema, options['token-id'], 'token-id');
  if (options.fingerprint !== undefined) changes.fingerprint = parseOrThrow(fingerprintSchema, options.fingerprint, 'fingerprint');
  if (options.unpin) changes.fingerprint = null;
  if (options.tag !== undefined) changes.tags = parseOrThrow(tagsSchema, options.tag, 'tag');
  if (options.notes !== undefined) changes.notes = options.notes.trim() || null;
  if (options.enable) changes.enabled = true;
  if (options.disable) changes.enabled = false;
  if (Object.keys(changes).length === 1 && !options.secret) {
    throw new CliError(
      'Nothing to change: pass --name, --url, --token-id, --secret, --fingerprint/--unpin, --tag, --notes or --enable/--disable.',
    );
  }
  if (options.secret) changes.tokenSecret = await askSecret(io);

  for (;;) {
    try {
      const { host: updated, check } = await services.hosts.update(host.id, changes, CLI);
      io.print(`Updated ${updated.name}.`);
      if (check) printCheck(io, check);
      return;
    } catch (error) {
      const check = failedCheck(error);
      if (!check) throw error;
      const pinned = await offerToPin(io, check, changes.url ?? host.url);
      if (pinned) {
        changes.fingerprint = pinned;
        continue;
      }
      throw new CliError(`${check.message}.\nNothing changed. Pass --force to save it anyway.`);
    }
  }
}

// ------------------------------------------------------------------ host:test

export async function testHost(services: HostServices, idOrName: string | undefined, io: CommandIo) {
  const host = await services.hosts.find(required(idOrName, 'a host name or id'));
  const { check } = await services.hosts.test(host.id, CLI);
  // A failure goes to stderr with exit code 1, so scripts and monitoring can rely on it.
  if (!check.ok) throw new CliError(`Connection failed [${check.code}]: ${check.message}.`);
  printCheck(io, check);
}

// ------------------------------------------------------------------ host:cert

export async function showCertificate(services: HostServices, url: string | undefined, io: CommandIo) {
  const cert = await services.hosts.certificate(parseOrThrow(hostUrlSchema, required(url, 'an API address'), 'url'));
  io.print(`Fingerprint  ${cert.fingerprint}`);
  io.print(`Trusted      ${cert.trusted ? 'yes (by a certificate authority)' : `no (${cert.trustError})`}`);
  io.print(`Subject      ${cert.subject ?? '-'}`);
  io.print(`Issuer       ${cert.issuer ?? '-'}`);
  io.print(`Names        ${cert.subjectAltName ?? '-'}`);
  io.print(`Valid        ${cert.validFrom.slice(0, 10)} to ${cert.validTo.slice(0, 10)}`);
}

// ---------------------------------------------------------------- host:delete

export async function deleteHost(
  services: HostServices,
  idOrName: string | undefined,
  options: { yes?: boolean },
  io: CommandIo,
): Promise<void> {
  const host = await services.hosts.find(required(idOrName, 'a host name or id'));
  if (!options.yes) {
    if (!io.prompter.interactive) throw new CliError('Pass --yes to delete without a terminal to confirm on.');
    const answer = parseYesNo(
      await io.prompter.ask(`Remove ${host.name} (${host.url}) from virtman? The Proxmox node itself isn't touched. [y/N] `),
      false,
    );
    if (!answer) {
      io.print('Nothing deleted.');
      return;
    }
  }
  await services.hosts.delete(host.id, CLI);
  io.print(`Removed ${host.name} from virtman. Its history stays in log_hosts.`);
}

// -------------------------------------------------------------------- helpers

/** A file from scripts/pve-enroll.sh, validated. */
async function readEnrolment(path: string) {
  let json: unknown;
  try {
    json = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    throw new CliError(`Couldn't read ${path}: ${(error as Error).message}`);
  }
  const result = hostEnrolmentSchema.safeParse(json);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new CliError(`${path}: ${issue?.path.length ? `${issue.path.join('.')}: ` : ''}${issue?.message}`);
  }
  return result.data;
}

/** The failed check in a 422 from the service, or null for any other error. */
function failedCheck(error: unknown): Extract<CheckResult, { ok: false }> | null {
  if (!(error instanceof UnprocessableEntityException)) return null;
  const check = (error.getResponse() as { check?: CheckResult }).check;
  return check && !check.ok ? check : null;
}

/** On a terminal, after an untrusted certificate: show it and ask whether to pin it. */
async function offerToPin(
  io: CommandIo,
  check: Extract<CheckResult, { ok: false }>,
  url: string,
): Promise<string | null> {
  if (check.code !== 'tls-untrusted' || !check.fingerprint || !io.prompter.interactive) return null;
  io.print(`${url} presents a certificate that isn't CA-trusted (Proxmox's own is self-signed).`);
  io.print(`SHA-256 fingerprint: ${check.fingerprint}`);
  io.print('Compare it with the node: Datacenter > <node> > System > Certificates, or');
  io.print('  openssl x509 -in /etc/pve/local/pve-ssl.pem -noout -fingerprint -sha256');
  const answer = parseYesNo(await io.prompter.ask('Pin and trust this certificate? [y/N] '), false);
  return answer ? check.fingerprint : null;
}

function printCheck(io: CommandIo, check: CheckResult) {
  if (check.ok) {
    const where = [check.node && `node ${check.node}`, check.cluster && `cluster ${check.cluster}`].filter(Boolean);
    io.print(`Connection OK: Proxmox VE ${check.version}${where.length ? ` (${where.join(', ')})` : ''}.`);
  } else {
    io.print(`Connection failed [${check.code}]: ${check.message}.`);
  }
}

function health(host: Pick<HostView, 'lastCheckAt' | 'lastCheckOk'>): string {
  if (!host.lastCheckAt) return 'unchecked';
  return host.lastCheckOk ? 'ok' : 'failing';
}

function required(value: string | undefined, what: string): string {
  if (!value) throw new CliError(`Give ${what}.`);
  return value;
}

const isoMinute = (date: Date) => `${date.toISOString().slice(0, 16).replace('T', ' ')}Z`;

function printTable(io: CommandIo, head: string[], rows: string[][]) {
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd();
  io.print(line(head));
  for (const row of rows) io.print(line(row));
}

function parseOrThrow<S extends z.ZodType>(schema: S, value: unknown, name: string): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw new CliError(`Invalid --${name}: ${result.error.issues[0]?.message}`);
  return result.data;
}

/** The flag's value, or asked for (again on a terminal until valid). */
async function valueOrAsk<S extends z.ZodType>(
  io: CommandIo,
  schema: S,
  flag: string | undefined,
  name: string,
  question: string,
): Promise<z.infer<S>> {
  if (flag !== undefined) return parseOrThrow(schema, flag, name);
  for (;;) {
    const result = schema.safeParse(await io.prompter.ask(question));
    if (result.success) return result.data;
    const message = result.error.issues[0]?.message ?? 'Invalid value';
    if (!io.prompter.interactive) throw new CliError(message);
    io.print(message);
  }
}

/** Hidden, never a flag: a secret on the command line ends up in shell history and `ps`. */
async function askSecret(io: CommandIo): Promise<string> {
  for (;;) {
    const result = tokenSecretSchema.safeParse(await io.prompter.askHidden('Token secret: '));
    if (result.success) return result.data;
    const message = result.error.issues[0]?.message ?? 'Invalid secret';
    if (!io.prompter.interactive) throw new CliError(message);
    io.print(message);
  }
}

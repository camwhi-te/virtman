import { request } from 'node:http';
import { isIP } from 'node:net';
import { connect, type TLSSocket } from 'node:tls';
import { Injectable } from '@nestjs/common';

/** Where a Proxmox API is and how to sign in to it. */
export interface ProxmoxTarget {
  /** Origin only: `https://pve1.example.com:8006`. */
  url: string;
  /** `user@realm!tokenname` */
  tokenId: string;
  tokenSecret: string;
  /** SHA-256 `AA:BB:…` to pin, or null to require a CA-trusted certificate. */
  fingerprint: string | null;
}

export const PROBE_FAILURES = [
  'unreachable',
  'tls-error',
  'tls-untrusted',
  'fingerprint-mismatch',
  'unauthorized',
  'forbidden',
  'http-error',
  'not-proxmox',
  'secret-unreadable',
  'task-failed',
] as const;
export type ProbeFailureCode = (typeof PROBE_FAILURES)[number];

export type ProbeResult =
  | { ok: true; version: string; release: string | null; node: string | null; cluster: string | null }
  | {
      ok: false;
      code: ProbeFailureCode;
      message: string;
      /** The certificate the server presented, on `tls-untrusted` and `fingerprint-mismatch`. */
      fingerprint?: string;
    };

/** The certificate a server presents, for an admin to decide whether to pin it. */
export interface CertificateInfo {
  fingerprint: string;
  /** Trusted by a CA in Node's store and valid for the hostname: no pin needed. */
  trusted: boolean;
  trustError: string | null;
  subject: string | null;
  issuer: string | null;
  subjectAltName: string | null;
  validFrom: string;
  validTo: string;
}

/** Form parameters for a write. `undefined` is left out; booleans are sent as 1/0. */
export type ProxmoxParams = Record<string, string | number | boolean | undefined>;

export interface TaskResult {
  /** False when the wait timed out with the task still running. */
  done: boolean;
  exitstatus: string | null;
}

function encodeParams(params: ProxmoxParams): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    search.set(key, typeof value === 'boolean' ? (value ? '1' : '0') : String(value));
  }
  return search.toString();
}

export class ProbeError extends Error {
  constructor(
    readonly code: ProbeFailureCode,
    message: string,
    readonly fingerprint?: string,
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 10_000;
const MAX_BODY = 1_000_000;

/**
 * Talks to Proxmox VE's HTTP API (port 8006) with an API token.
 *
 * The TLS connection is made and checked before any request is written, so
 * the token never reaches a server whose certificate fails the check: either
 * the pinned fingerprint, or (with no pin) a CA-trusted certificate for the
 * hostname.
 */
@Injectable()
export class ProxmoxClient {
  /** Signs in and reads the version and the node's name: whether the host is usable. */
  async probe(target: ProxmoxTarget): Promise<ProbeResult> {
    try {
      const version = await this.get<{ version: string; release?: string }>(target, '/version');
      const { node, cluster } = await this.identify(target);
      return { ok: true, version: version.version, release: version.release ?? null, node, cluster };
    } catch (error) {
      if (error instanceof ProbeError) {
        return { ok: false, code: error.code, message: error.message, fingerprint: error.fingerprint };
      }
      throw error;
    }
  }

  /** The certificate the server presents, without sending anything. */
  async certificate(url: string): Promise<CertificateInfo> {
    const socket = await this.connect(new URL(url));
    try {
      const cert = socket.getPeerCertificate();
      return {
        fingerprint: cert.fingerprint256,
        trusted: socket.authorized,
        trustError: socket.authorized ? null : String(socket.authorizationError ?? 'not trusted'),
        subject: formatName(cert.subject),
        issuer: formatName(cert.issuer),
        subjectAltName: cert.subjectaltname ?? null,
        validFrom: new Date(cert.valid_from).toISOString(),
        validTo: new Date(cert.valid_to).toISOString(),
      };
    } finally {
      socket.destroy();
    }
  }

  /** GET /api2/json<path>, returning `data`. Throws ProbeError. */
  get<T>(target: ProxmoxTarget, path: string): Promise<T> {
    return this.request<T>(target, 'GET', path);
  }

  /** POST with form parameters. Async actions return a task's UPID: see waitForTask(). */
  post<T>(target: ProxmoxTarget, path: string, params: ProxmoxParams = {}): Promise<T> {
    return this.request<T>(target, 'POST', path, params);
  }

  put<T>(target: ProxmoxTarget, path: string, params: ProxmoxParams = {}): Promise<T> {
    return this.request<T>(target, 'PUT', path, params);
  }

  /** DELETE, with its parameters in the query string (Proxmox reads them there). */
  delete<T>(target: ProxmoxTarget, path: string, params: ProxmoxParams = {}): Promise<T> {
    const query = encodeParams(params);
    return this.request<T>(target, 'DELETE', query ? `${path}?${query}` : path);
  }

  /**
   * Polls a task until it ends or `timeoutMs` passes. A task that ended with
   * an error throws ProbeError('task-failed') with Proxmox's exit status.
   */
  async waitForTask(target: ProxmoxTarget, node: string, upid: string, timeoutMs = 120_000): Promise<TaskResult> {
    const path = `/nodes/${encodeURIComponent(node)}/tasks/${encodeURIComponent(upid)}/status`;
    const deadline = Date.now() + timeoutMs;
    let wait = 250;
    for (;;) {
      const status = await this.get<{ status: string; exitstatus?: string }>(target, path);
      if (status.status === 'stopped') {
        if (status.exitstatus && status.exitstatus !== 'OK' && !status.exitstatus.startsWith('WARNINGS')) {
          throw new ProbeError('task-failed', status.exitstatus);
        }
        return { done: true, exitstatus: status.exitstatus ?? null };
      }
      if (Date.now() >= deadline) return { done: false, exitstatus: null };
      await new Promise((resolve) => setTimeout(resolve, wait));
      wait = Math.min(wait * 2, 2_000);
    }
  }

  private async request<T>(target: ProxmoxTarget, method: string, path: string, params?: ProxmoxParams): Promise<T> {
    const url = new URL(target.url);
    const socket = await this.connect(url);
    this.verify(socket, target.fingerprint);
    const body = params ? encodeParams(params) : null;

    const { status, body: text } = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = request(
        {
          host: url.hostname,
          port: url.port || 443,
          path: `/api2/json${path}`,
          method,
          headers: {
            accept: 'application/json',
            authorization: `PVEAPIToken=${target.tokenId}=${target.tokenSecret}`,
            connection: 'close',
            ...(body !== null
              ? { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) }
              : {}),
          },
          // The socket that passed verify(): the request goes nowhere else.
          createConnection: () => socket,
        },
        (res) => {
          let size = 0;
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_BODY) req.destroy(new ProbeError('not-proxmox', 'The response was too large'));
            else chunks.push(chunk);
          });
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
          res.on('error', reject);
        },
      );
      req.setTimeout(TIMEOUT_MS, () => req.destroy(new ProbeError('unreachable', 'The API took too long to answer')));
      req.on('error', (error) => reject(error instanceof ProbeError ? error : connectionError(error)));
      req.end(body ?? undefined);
    }).finally(() => socket.destroy());

    if (status === 401) {
      throw new ProbeError('unauthorized', 'Proxmox rejected the API token: check the token ID and secret');
    }
    if (status === 403) {
      throw new ProbeError('forbidden', `The API token isn't allowed to ${method === 'GET' ? 'read' : 'change'} ${path.split('?')[0]}`);
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new ProbeError('not-proxmox', `Got HTTP ${status} without a JSON body: is this a Proxmox VE API?`);
    }
    if (status < 200 || status >= 300) {
      const { message, errors } = (json ?? {}) as { message?: unknown; errors?: unknown };
      const parts: string[] = [];
      if (typeof message === 'string' && message.trim()) parts.push(message.trim());
      // Parameter errors: { errors: { memory: "value must be at least 16" } }
      if (errors && typeof errors === 'object') {
        for (const [key, value] of Object.entries(errors)) parts.push(`${key}: ${String(value).trim()}`);
      }
      throw new ProbeError('http-error', `Proxmox answered HTTP ${status}${parts.length ? `: ${parts.join('; ')}` : ''}`);
    }
    if (!json || typeof json !== 'object' || !('data' in json)) {
      throw new ProbeError('not-proxmox', 'The response has no `data`: is this a Proxmox VE API?');
    }
    return (json as { data: T }).data;
  }

  /** The node's own name, and its cluster's when it's in one. */
  private async identify(target: ProxmoxTarget): Promise<{ node: string | null; cluster: string | null }> {
    type Entry = { type: string; name: string; local?: number };
    try {
      const status = await this.get<Entry[]>(target, '/cluster/status');
      return {
        node: status.find((e) => e.type === 'node' && e.local)?.name ?? null,
        cluster: status.find((e) => e.type === 'cluster')?.name ?? null,
      };
    } catch (error) {
      // /cluster/status needs Sys.Audit; a narrower token still works.
      if (!(error instanceof ProbeError) || error.code !== 'forbidden') throw error;
      const nodes = await this.get<{ node: string }[]>(target, '/nodes').catch(() => []);
      return { node: nodes.length === 1 ? nodes[0].node : null, cluster: null };
    }
  }

  private connect(url: URL): Promise<TLSSocket> {
    if (url.protocol !== 'https:') return Promise.reject(new ProbeError('tls-error', 'Only https:// URLs are supported'));
    const host = url.hostname.replace(/^\[|\]$/g, '');
    return new Promise((resolve, reject) => {
      const socket = connect({
        host,
        port: Number(url.port || 443),
        // SNI takes names only; Node warns on an IP.
        servername: isIP(host) ? undefined : host,
        // Checked in verify() instead, so a pinned self-signed certificate can pass.
        rejectUnauthorized: false,
        ALPNProtocols: ['http/1.1'],
      });
      socket.setTimeout(TIMEOUT_MS, () => socket.destroy(new ProbeError('unreachable', `No answer from ${url.host}`)));
      socket.once('secureConnect', () => {
        socket.setTimeout(0);
        resolve(socket);
      });
      socket.once('error', (error) => reject(error instanceof ProbeError ? error : connectionError(error)));
    });
  }

  private verify(socket: TLSSocket, fingerprint: string | null) {
    const presented = socket.getPeerCertificate().fingerprint256;
    if (fingerprint) {
      if (presented?.toUpperCase() !== fingerprint.toUpperCase()) {
        socket.destroy();
        throw new ProbeError(
          'fingerprint-mismatch',
          "The server's certificate doesn't match the pinned fingerprint. If its certificate was replaced, pin the new one",
          presented,
        );
      }
    } else if (!socket.authorized) {
      socket.destroy();
      throw new ProbeError(
        'tls-untrusted',
        `The server's certificate isn't trusted (${String(socket.authorizationError)}). Pin its fingerprint to trust it`,
        presented,
      );
    }
  }
}

function connectionError(error: Error): ProbeError {
  const code = (error as NodeJS.ErrnoException).code ?? '';
  const messages: Record<string, string> = {
    ECONNREFUSED: 'Connection refused: is pveproxy running, and is the port right (usually 8006)?',
    ENOTFOUND: "The hostname doesn't resolve",
    EAI_AGAIN: "The hostname couldn't be resolved (DNS error)",
    EHOSTUNREACH: 'The host is unreachable',
    ENETUNREACH: 'The network is unreachable',
    ETIMEDOUT: 'The connection timed out',
    ECONNRESET: 'The connection was reset',
  };
  if (messages[code]) return new ProbeError('unreachable', messages[code]);
  if (code.startsWith('ERR_SSL') || code === 'EPROTO') {
    return new ProbeError('tls-error', `TLS failed (${code}): is the URL https:// and the port right?`);
  }
  return new ProbeError('unreachable', error.message || code || 'Connection failed');
}

function formatName(name: object | undefined): string | null {
  if (!name) return null;
  const parts = Object.entries(name as Record<string, string | string[] | undefined>)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${Array.isArray(v) ? v.join('+') : v}`);
  return parts.length ? parts.join(', ') : null;
}

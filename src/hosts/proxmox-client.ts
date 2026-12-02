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
  async get<T>(target: ProxmoxTarget, path: string): Promise<T> {
    const url = new URL(target.url);
    const socket = await this.connect(url);
    this.verify(socket, target.fingerprint);

    const { status, body } = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = request(
        {
          host: url.hostname,
          port: url.port || 443,
          path: `/api2/json${path}`,
          method: 'GET',
          headers: {
            accept: 'application/json',
            authorization: `PVEAPIToken=${target.tokenId}=${target.tokenSecret}`,
            connection: 'close',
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
      req.end();
    }).finally(() => socket.destroy());

    if (status === 401) {
      throw new ProbeError('unauthorized', 'Proxmox rejected the API token: check the token ID and secret');
    }
    if (status === 403) {
      throw new ProbeError('forbidden', `The API token isn't allowed to read ${path}`);
    }
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      throw new ProbeError('not-proxmox', `Got HTTP ${status} without a JSON body: is this a Proxmox VE API?`);
    }
    if (status < 200 || status >= 300) {
      const message = (json as { message?: unknown } | null)?.message;
      const detail = typeof message === 'string' && message.trim() ? `: ${message.trim()}` : '';
      throw new ProbeError('http-error', `Proxmox answered HTTP ${status}${detail}`);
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

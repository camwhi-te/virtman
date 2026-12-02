import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface FakeProxmox {
  /** `https://127.0.0.1:<port>`, as the app stores it. */
  url: string;
  /** SHA-256 of its self-signed certificate, `AA:BB:…`. */
  fingerprint: string;
  tokenId: string;
  tokenSecret: string;
  /** Every Authorization header received, to check what was (not) sent. */
  authHeaders: string[];
  /** Change how it answers. */
  state: { node: string; cluster: string | null; version: string; clusterStatusForbidden: boolean };
  close(): Promise<void>;
}

/**
 * A Proxmox VE API stand-in on 127.0.0.1 with a fresh self-signed certificate
 * (like a real node's): answers /version, /cluster/status and /nodes for one
 * API token, 401 for anything else.
 */
export async function startFakeProxmox(): Promise<FakeProxmox> {
  const dir = mkdtempSync(join(tmpdir(), 'fake-pve-'));
  execFileSync(
    'openssl',
    [
      'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
      '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'), '-days', '2',
      '-subj', '/CN=fake-pve', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ],
    { stdio: 'ignore' },
  );
  const cert = readFileSync(join(dir, 'cert.pem'));
  const key = readFileSync(join(dir, 'key.pem'));
  rmSync(dir, { recursive: true, force: true });

  const fake = {
    tokenId: 'root@pam!virtman',
    tokenSecret: '3f0e4c1a-6b5d-4e2f-9a8b-7c6d5e4f3a2b',
    authHeaders: [] as string[],
    state: { node: 'pve', cluster: null as string | null, version: '9.0.3', clusterStatusForbidden: false },
  };

  const server: Server = createServer({ cert, key }, (req, res) => {
    const auth = req.headers.authorization ?? '';
    fake.authHeaders.push(auth);
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (auth !== `PVEAPIToken=${fake.tokenId}=${fake.tokenSecret}`) return send(401, { data: null });
    const { state } = fake;
    switch (req.url) {
      case '/api2/json/version':
        return send(200, { data: { version: state.version, release: state.version.split('.').slice(0, 2).join('.'), repoid: 'abc' } });
      case '/api2/json/cluster/status':
        if (state.clusterStatusForbidden) return send(403, { data: null, message: 'Permission check failed' });
        return send(200, {
          data: [
            ...(state.cluster ? [{ type: 'cluster', name: state.cluster, nodes: 1 }] : []),
            { type: 'node', name: state.node, local: 1, online: 1 },
          ],
        });
      case '/api2/json/nodes':
        return send(200, { data: [{ node: state.node, status: 'online' }] });
      default:
        return send(404, { data: null, message: 'Not found' });
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  // The same object the server reads, so a test can change tokenSecret or state.
  return Object.assign(fake, {
    url: `https://127.0.0.1:${port}`,
    fingerprint: new X509Certificate(cert).fingerprint256,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  });
}

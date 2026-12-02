import { createServer, type Server } from 'node:net';
import type { AddressInfo } from 'node:net';
import { startFakeProxmox, type FakeProxmox } from '../../test/support/fake-proxmox.js';
import { ProxmoxClient, type ProxmoxTarget } from './proxmox-client.js';

describe('ProxmoxClient (against a fake Proxmox with a self-signed certificate)', () => {
  let pve: FakeProxmox;
  const client = new ProxmoxClient();
  const target = (over: Partial<ProxmoxTarget> = {}): ProxmoxTarget => ({
    url: pve.url,
    tokenId: pve.tokenId,
    tokenSecret: pve.tokenSecret,
    fingerprint: pve.fingerprint,
    ...over,
  });

  beforeAll(async () => {
    pve = await startFakeProxmox();
  });
  afterAll(() => pve.close());
  beforeEach(() => {
    pve.authHeaders.length = 0;
    pve.state.cluster = null;
    pve.state.clusterStatusForbidden = false;
  });

  it('reads the version, node and cluster with a pinned certificate', async () => {
    pve.state.cluster = 'lab';
    expect(await client.probe(target())).toEqual({ ok: true, version: '9.0.3', release: '9.0', node: 'pve', cluster: 'lab' });
  });

  it('accepts the pin in any case', async () => {
    expect((await client.probe(target({ fingerprint: pve.fingerprint.toLowerCase() }))).ok).toBe(true);
  });

  it('falls back to /nodes when /cluster/status is forbidden', async () => {
    pve.state.clusterStatusForbidden = true;
    expect(await client.probe(target())).toMatchObject({ ok: true, node: 'pve', cluster: null });
  });

  it('refuses an untrusted certificate without a pin, before sending the token', async () => {
    const result = await client.probe(target({ fingerprint: null }));
    expect(result).toMatchObject({ ok: false, code: 'tls-untrusted', fingerprint: pve.fingerprint });
    expect(pve.authHeaders).toEqual([]);
  });

  it('refuses a certificate that does not match the pin, before sending the token', async () => {
    const wrong = Array(32).fill('00').join(':');
    const result = await client.probe(target({ fingerprint: wrong }));
    expect(result).toMatchObject({ ok: false, code: 'fingerprint-mismatch', fingerprint: pve.fingerprint });
    expect(pve.authHeaders).toEqual([]);
  });

  it('reports a rejected token', async () => {
    expect(await client.probe(target({ tokenSecret: 'wrong' }))).toMatchObject({ ok: false, code: 'unauthorized' });
  });

  it('reports a closed port', async () => {
    const server: Server = createServer();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    await new Promise((r) => server.close(r));
    expect(await client.probe(target({ url: `https://127.0.0.1:${port}` }))).toMatchObject({ ok: false, code: 'unreachable' });
  });

  it('reports a server that does not speak TLS', async () => {
    const server: Server = createServer((socket) => socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    try {
      expect(await client.probe(target({ url: `https://127.0.0.1:${port}` }))).toMatchObject({ ok: false, code: 'tls-error' });
    } finally {
      server.close();
    }
  });

  it('describes the certificate for pinning without sending anything', async () => {
    const cert = await client.certificate(pve.url);
    expect(cert).toMatchObject({ fingerprint: pve.fingerprint, trusted: false, subject: 'CN=fake-pve' });
    expect(cert.subjectAltName).toContain('127.0.0.1');
    expect(pve.authHeaders).toEqual([]);
  });
});

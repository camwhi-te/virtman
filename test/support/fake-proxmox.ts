import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface FakeGuest {
  vmid: number;
  name: string;
  status: 'running' | 'stopped';
  template?: number;
  config: Record<string, unknown>;
  /** QEMU: the agent's network-get-interfaces result, or 'error' when the agent doesn't answer. */
  agent?: unknown[] | 'error';
  /** LXC: GET /lxc/{vmid}/interfaces. */
  interfaces?: unknown[];
  /** Resource use, in the qemu list and /status/current (cpu, cpus, mem, maxmem, netin, diskwrite, uptime, …). */
  stats?: Record<string, number>;
}

export interface FakeState {
  node: string;
  cluster: string | null;
  version: string;
  clusterStatusForbidden: boolean;
  /** GET /nodes/{node}/network */
  network: unknown[];
  qemu: FakeGuest[];
  lxc: FakeGuest[];
  /** GET /nodes/{node}/storage, and the ISOs in each (`content` includes `iso`). */
  storage: { storage: string; type: string; content: string; total: number; avail: number; active: number }[];
  isos: { volid: string; size: number }[];
  /** Makes `start` tasks fail with this exit status (e.g. no KVM), when set. */
  startError: string | null;
  /** GET /nodes/{node}/status: the node's memory, bytes. */
  memoryTotal: number;
  /** Delay before a clone's task is created (ms), to widen race windows in tests. */
  cloneDelayMs: number;
}

/** A write the fake received, for tests to check what virtman sent. */
export interface FakeRequest {
  method: string;
  path: string;
  params: Record<string, string>;
}

export interface FakeProxmox {
  /** `https://127.0.0.1:<port>`, as the app stores it. */
  url: string;
  /** SHA-256 of its self-signed certificate, `AA:BB:…`. */
  fingerprint: string;
  tokenId: string;
  tokenSecret: string;
  /** Every Authorization header received, to check what was (not) sent. */
  authHeaders: string[];
  /** Every POST, PUT and DELETE received. */
  writes: FakeRequest[];
  /** Change how it answers. */
  state: FakeState;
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
    writes: [] as FakeRequest[],
    state: {
      node: 'pve',
      cluster: null,
      version: '9.0.3',
      clusterStatusForbidden: false,
      network: [{ iface: 'eno1', type: 'eth', active: 1 }],
      qemu: [],
      lxc: [],
      storage: [{ storage: 'local', type: 'dir', content: 'iso,images,backup', total: 100 * 1024 ** 3, avail: 80 * 1024 ** 3, active: 1 }],
      isos: [{ volid: 'local:iso/debian-13.iso', size: 700 * 1024 ** 2 }],
      startError: null,
      memoryTotal: 64 * 1024 ** 3,
      cloneDelayMs: 0,
    } as FakeState,
  };

  const tasks = new Map<string, string>(); // UPID → exit status
  let taskCount = 0;
  const task = (exitstatus = 'OK') => {
    const upid = `UPID:${fake.state.node}:00000001:00000001:${(++taskCount).toString(16).padStart(8, '0')}:qmtask:100:root@pam:`;
    tasks.set(upid, exitstatus);
    return upid;
  };

  const server: Server = createServer({ cert, key }, (req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => handle(req.method ?? 'GET', req.url ?? '', req.headers.authorization ?? '', Buffer.concat(chunks).toString('utf8'), res));
  });

  function handle(method: string, rawUrl: string, auth: string, body: string, res: import('node:http').ServerResponse) {
    fake.authHeaders.push(auth);
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (auth !== `PVEAPIToken=${fake.tokenId}=${fake.tokenSecret}`) return send(401, { data: null });
    const { state } = fake;
    const url = new URL(rawUrl, 'https://x');
    const path = url.pathname.replace(/^\/api2\/json/, '');
    const params = Object.fromEntries(method === 'DELETE' ? url.searchParams : new URLSearchParams(body));
    if (method !== 'GET') fake.writes.push({ method, path, params });
    const vmRoute = new RegExp(`^/nodes/${state.node}/qemu/(\\d+)(/.*)?$`).exec(path);
    const vm = vmRoute ? state.qemu.find((g) => g.vmid === Number(vmRoute[1])) : undefined;
    const missing = () => send(500, { data: null, message: `Configuration file 'nodes/${state.node}/qemu-server/${vmRoute![1]}.conf' does not exist` });

    if (method === 'GET' && path === '/cluster/nextid') {
      let id = 100;
      while (state.qemu.some((g) => g.vmid === id) || state.lxc.some((g) => g.vmid === id)) id++;
      return send(200, { data: String(id) });
    }
    if (method === 'GET' && path === `/nodes/${state.node}/status`) {
      return send(200, { data: { memory: { total: state.memoryTotal, used: 0, free: state.memoryTotal } } });
    }
    if (method === 'GET' && path === `/nodes/${state.node}/storage`) return send(200, { data: state.storage.map((s) => ({ ...s, enabled: 1 })) });
    if (method === 'GET' && /^\/nodes\/[^/]+\/storage\/[^/]+\/content$/.test(path)) return send(200, { data: state.isos });
    const taskRoute = /^\/nodes\/[^/]+\/tasks\/([^/]+)\/status$/.exec(path);
    if (method === 'GET' && taskRoute) {
      const exitstatus = tasks.get(decodeURIComponent(taskRoute[1]));
      if (exitstatus === undefined) return send(500, { data: null, message: 'no such task' });
      return send(200, { data: { status: 'stopped', exitstatus } });
    }
    if (method === 'POST' && path === `/nodes/${state.node}/qemu`) {
      const vmid = Number(params.vmid);
      if (state.qemu.some((g) => g.vmid === vmid)) return send(500, { data: null, message: `unable to create VM ${vmid} - VM ${vmid} already exists on node '${state.node}'` });
      const { vmid: _v, start: _s, ...config } = params;
      for (const [k, v] of Object.entries(config)) {
        // A new disk `local:20` becomes a volume with its size, as Proxmox does.
        const size = /^([^:,]+):(\d+)(,.*)?$/.exec(v);
        if (/^(scsi|virtio|sata|ide)\d+$/.test(k) && size) config[k] = `${size[1]}:${vmid}/vm-${vmid}-disk-0.raw${size[3] ?? ''},size=${size[2]}G`;
      }
      state.qemu.push({ vmid, name: params.name, status: 'stopped', config });
      return send(200, { data: task() });
    }
    if (vmRoute) {
      const sub = vmRoute[2] ?? '';
      if (!vm) return missing();
      if (method === 'POST' && sub === '/clone') {
        const newid = Number(params.newid);
        const finish = () => {
          if (state.qemu.some((g) => g.vmid === newid)) return send(500, { data: null, message: `unable to create VM ${newid}: config file already exists` });
          const config: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(vm.config)) {
            config[k] = typeof v === 'string' ? v.replaceAll(`vm-${vm.vmid}-`, `vm-${newid}-`).replaceAll(`:${vm.vmid}/`, `:${newid}/`).replace(/base-\d+-/, `vm-${newid}-`) : v;
          }
          delete config.template;
          state.qemu.push({ vmid: newid, name: params.name ?? `copy-${vm.name}`, status: 'stopped', config: { ...config, name: params.name ?? vm.name } });
          return send(200, { data: task() });
        };
        if (state.cloneDelayMs) setTimeout(finish, state.cloneDelayMs);
        else finish();
        return;
      }
      if (method === 'GET' && sub === '/status/current') {
        return send(200, { data: { vmid: vm.vmid, name: vm.name, status: vm.status, uptime: vm.status === 'running' ? 42 : 0, cpu: 0.05, mem: 256 * 1024 ** 2, maxdisk: 0, template: vm.template, ...vm.stats } });
      }
      if (method === 'GET' && sub === '/pending') {
        return send(200, { data: Object.keys(vm.config).map((key) => ({ key, value: vm.config[key] })) });
      }
      if (method === 'POST' && sub === '/config') {
        const { delete: remove, ...set } = params;
        Object.assign(vm.config, set);
        for (const key of remove?.split(',') ?? []) delete vm.config[key];
        if (set.name) vm.name = set.name;
        return send(200, { data: task() });
      }
      if (method === 'PUT' && sub === '/resize') {
        vm.config[params.disk] = String(vm.config[params.disk]).replace(/size=[^,]+/, `size=${params.size}`);
        return send(200, { data: task() });
      }
      const power = /^\/status\/(start|stop|shutdown|reboot)$/.exec(sub);
      if (method === 'POST' && power) {
        if (power[1] === 'start') {
          if (vm.status === 'running') return send(500, { data: null, message: `VM ${vm.vmid} already running` });
          if (state.startError) return send(200, { data: task(state.startError) });
          vm.status = 'running';
        } else if (vm.status !== 'running') {
          return send(500, { data: null, message: `VM ${vm.vmid} not running` });
        } else if (power[1] !== 'reboot') {
          vm.status = 'stopped';
        }
        return send(200, { data: task() });
      }
      if (method === 'DELETE' && sub === '') {
        if (vm.status === 'running') return send(500, { data: null, message: `VM ${vm.vmid} is running - destroy failed` });
        state.qemu = state.qemu.filter((g) => g !== vm);
        return send(200, { data: task() });
      }
    }
    if (method !== 'GET') return send(501, { data: null, message: `Method '${method} ${path}' not implemented` });

    const guestRoute = /^\/api2\/json\/nodes\/([^/]+)\/(qemu|lxc)(?:\/(\d+)\/(config|interfaces|agent\/network-get-interfaces))?$/.exec(rawUrl);
    if (rawUrl === `/api2/json/nodes/${state.node}/network`) return send(200, { data: state.network });
    if (guestRoute && guestRoute[1] === state.node) {
      const [, , type, vmid, what] = guestRoute;
      const list = type === 'qemu' ? state.qemu : state.lxc;
      if (!vmid) return send(200, { data: list.map(({ vmid, name, status, template, stats }) => ({ vmid, name, status, template, ...stats })) });
      const guest = list.find((g) => g.vmid === Number(vmid));
      if (!guest) return send(500, { data: null, message: `Configuration file 'nodes/${state.node}/${type}/${vmid}.conf' does not exist` });
      if (what === 'config') return send(200, { data: guest.config });
      if (what === 'interfaces') return send(200, { data: guest.interfaces ?? [] });
      if (guest.agent === 'error' || !guest.agent) return send(500, { data: null, message: 'QEMU guest agent is not running' });
      return send(200, { data: { result: guest.agent } });
    }
    switch (rawUrl) {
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
  }
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  // The same object the server reads, so a test can change tokenSecret or state.
  return Object.assign(fake, {
    url: `https://127.0.0.1:${port}`,
    fingerprint: new X509Certificate(cert).fingerprint256,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  });
}

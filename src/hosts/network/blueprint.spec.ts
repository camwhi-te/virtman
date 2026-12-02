import {
  addressUsage,
  buildBlueprint,
  subnetAddresses,
  summarizeSubnet,
  type AddressNote,
  type RawGuest,
  type RawInterface,
} from './blueprint.js';
import { agentEnabled, parseLxcNics, parseQemuNics } from './guest-config.js';
import { formatIpv4, parseCidr, parseIpv4, usableRange } from './ipv4.js';

describe('ipv4', () => {
  it('parses and formats', () => {
    expect(parseIpv4('203.0.113.10')).toBe(3405803786);
    expect(formatIpv4(3405803786)).toBe('203.0.113.10');
    for (const bad of ['1.2.3', '1.2.3.256', '01.2.3.4', 'a.b.c.d', '']) expect(parseIpv4(bad)).toBeNull();
  });

  it('finds subnet bounds', () => {
    const c = parseCidr('203.0.113.10/27')!;
    expect([formatIpv4(c.network), formatIpv4(c.broadcast), c.prefix]).toEqual(['203.0.113.0', '203.0.113.31', 27]);
    expect(usableRange(c).map(formatIpv4)).toEqual(['203.0.113.1', '203.0.113.30']);
    expect(usableRange(parseCidr('10.0.0.0/31')!).map(formatIpv4)).toEqual(['10.0.0.0', '10.0.0.1']);
    expect(parseCidr('10.0.0.1/33')).toBeNull();
    expect(parseCidr('10.0.0.1')).toBeNull();
  });
});

describe('guest config parsing', () => {
  it('reads QEMU NICs with cloud-init addresses', () => {
    const nics = parseQemuNics({
      net0: 'virtio=bc:24:11:aa:bb:cc,bridge=vmbr0,firewall=1',
      ipconfig0: 'ip=203.0.113.10/27,gw=203.0.113.1',
      net1: 'e1000=BC:24:11:00:00:01,bridge=vmbr1,tag=20',
      ipconfig1: 'ip=dhcp',
      net2: 'virtio=BC:24:11:00:00:02,bridge=vmbr1',
    });
    expect(nics).toEqual([
      { id: 'net0', bridge: 'vmbr0', vlan: null, mac: 'BC:24:11:AA:BB:CC', ipv4: '203.0.113.10/27', gateway: '203.0.113.1', dhcp: false },
      { id: 'net1', bridge: 'vmbr1', vlan: 20, mac: 'BC:24:11:00:00:01', ipv4: null, gateway: null, dhcp: true },
      { id: 'net2', bridge: 'vmbr1', vlan: null, mac: 'BC:24:11:00:00:02', ipv4: null, gateway: null, dhcp: false },
    ]);
  });

  it('reads LXC NICs, and net10 after net2', () => {
    const nics = parseLxcNics({
      net10: 'name=eth1,bridge=vmbr1,hwaddr=BC:24:11:00:00:0A,ip=dhcp,type=veth',
      net2: 'name=eth0,bridge=vmbr0,gw=10.0.0.1,hwaddr=bc:24:11:00:00:02,ip=10.0.0.5/24,type=veth',
    });
    expect(nics.map((n) => [n.id, n.ipv4, n.gateway, n.dhcp, n.mac])).toEqual([
      ['net2', '10.0.0.5/24', '10.0.0.1', false, 'BC:24:11:00:00:02'],
      ['net10', null, null, true, 'BC:24:11:00:00:0A'],
    ]);
  });

  it('detects the guest agent', () => {
    expect(agentEnabled({ agent: 1 })).toBe(true);
    expect(agentEnabled({ agent: '1,fstrim_cloned_disks=1' })).toBe(true);
    expect(agentEnabled({ agent: 'enabled=1' })).toBe(true);
    expect(agentEnabled({ agent: 'enabled=0' })).toBe(false);
    expect(agentEnabled({})).toBe(false);
  });
});

describe('buildBlueprint', () => {
  const interfaces: RawInterface[] = [
    { iface: 'lo', type: 'loopback' },
    { iface: 'eno1', type: 'eth', active: 1 },
    { iface: 'vmbr0', type: 'bridge', active: 1, cidr: '198.51.100.2/29', gateway: '198.51.100.1', bridge_ports: 'eno1' },
    // A routed public block: the node has no address in it.
    { iface: 'vmbr1', type: 'bridge', active: 1, bridge_ports: 'none' },
    { iface: 'vmbr2', type: 'bridge', active: 1, cidr: '10.10.10.1/24', bridge_ports: '' },
  ];
  const guests: RawGuest[] = [
    {
      vmid: 101,
      type: 'qemu',
      name: 'web1',
      status: 'running',
      nics: parseQemuNics({ net0: 'virtio=BC:24:11:00:00:01,bridge=vmbr1', ipconfig0: 'ip=203.0.113.10/28,gw=203.0.113.1' }),
      runtime: [{ mac: 'bc:24:11:00:00:01', address: '203.0.113.10/28' }, { mac: null, address: '127.0.0.1/8' }],
    },
    {
      vmid: 102,
      type: 'lxc',
      name: 'db1',
      status: 'running',
      nics: parseLxcNics({ net0: 'name=eth0,bridge=vmbr2,hwaddr=BC:24:11:00:00:02,ip=dhcp' }),
      runtime: [{ mac: 'BC:24:11:00:00:02', address: '10.10.10.50/24' }],
    },
    {
      vmid: 103,
      type: 'qemu',
      name: 'clash',
      status: 'stopped',
      nics: parseQemuNics({ net0: 'virtio=BC:24:11:00:00:03,bridge=vmbr2', ipconfig0: 'ip=10.10.10.50/24' }),
      runtime: [],
    },
    {
      vmid: 104,
      type: 'qemu',
      name: 'stray',
      status: 'stopped',
      nics: parseQemuNics({ net0: 'virtio=BC:24:11:00:00:04,bridge=vmbr0', ipconfig0: 'ip=192.0.2.7/32' }),
      runtime: [],
    },
  ];
  const bp = buildBlueprint('pve1', interfaces, guests, [], new Date('2026-12-02T00:00:00Z'));
  const notes = new Map<string, AddressNote>([
    ['203.0.113.11', { reserved: true, note: 'customer 42', updatedAt: new Date() }],
    ['203.0.113.12', { reserved: false, note: 'old router', updatedAt: new Date() }],
  ]);
  const usage = addressUsage(bp);

  it('finds subnets from the node and from its guests', () => {
    expect(bp.subnets).toEqual([
      { cidr: '10.10.10.0/24', interface: 'vmbr2', gateway: null, hostAddress: '10.10.10.1', source: 'host' },
      { cidr: '198.51.100.0/29', interface: 'vmbr0', gateway: '198.51.100.1', hostAddress: '198.51.100.2', source: 'host' },
      { cidr: '203.0.113.0/28', interface: 'vmbr1', gateway: '203.0.113.1', hostAddress: null, source: 'guests' },
    ]);
    expect(bp.interfaces.map((i) => i.name)).toEqual(['eno1', 'vmbr0', 'vmbr1', 'vmbr2']);
    expect(bp.interfaces.find((i) => i.name === 'vmbr1')!.ports).toEqual([]);
  });

  it('merges runtime addresses into the NIC with the same MAC, once', () => {
    const web1 = bp.guests.find((g) => g.vmid === 101)!;
    expect(web1.nics[0].addresses).toEqual([{ address: '203.0.113.10/28', source: 'config' }]);
    expect(web1.otherAddresses).toEqual([]); // loopback ignored
    const db1 = bp.guests.find((g) => g.vmid === 102)!;
    expect(db1.nics[0]).toMatchObject({ dhcp: true, addresses: [{ address: '10.10.10.50/24', source: 'runtime' }] });
  });

  it('warns about conflicts and addresses outside every subnet', () => {
    expect(bp.warnings).toEqual([
      "VM 104 (stray) uses 192.0.2.7, which isn't in any subnet on this host.",
      '10.10.10.50 is used by CT 102 (db1) and VM 103 (clash).',
    ]);
  });

  it('lists every address of a subnet with its status', () => {
    const rows = subnetAddresses(bp.subnets[2], usage, notes);
    expect(rows).toHaveLength(16);
    const by = (a: string) => rows.find((r) => r.address === a)!;
    expect(by('203.0.113.0').status).toBe('network');
    expect(by('203.0.113.1').status).toBe('gateway');
    expect(by('203.0.113.10')).toMatchObject({ status: 'guest', users: [{ kind: 'qemu', vmid: 101, nic: 'net0' }] });
    expect(by('203.0.113.11')).toMatchObject({ status: 'reserved', note: 'customer 42' });
    expect(by('203.0.113.12')).toMatchObject({ status: 'free', note: 'old router' });
    expect(by('203.0.113.15').status).toBe('broadcast');

    const lan = subnetAddresses(bp.subnets[0], usage, notes);
    expect(lan.find((r) => r.address === '10.10.10.1')!.status).toBe('host');
    expect(lan.find((r) => r.address === '10.10.10.50')!.status).toBe('conflict');
  });

  it("doesn't count the node as its guests' gateway as a conflict", () => {
    const nat = buildBlueprint(
      'pve1',
      [{ iface: 'vmbr2', type: 'bridge', cidr: '10.10.10.1/24' }],
      [{ vmid: 1, type: 'qemu', name: null, status: 'stopped', runtime: [], nics: parseQemuNics({ net0: 'virtio=AA:00:00:00:00:01,bridge=vmbr2', ipconfig0: 'ip=10.10.10.5/24,gw=10.10.10.1' }) }],
    );
    expect(nat.subnets[0].gateway).toBe('10.10.10.1');
    expect(nat.warnings).toEqual([]);
    const row = subnetAddresses(nat.subnets[0], addressUsage(nat), new Map()).find((r) => r.address === '10.10.10.1')!;
    expect(row).toMatchObject({ status: 'host', users: [{ kind: 'node' }, { kind: 'gateway' }] });
  });

  it('summarises usage per subnet', () => {
    expect(summarizeSubnet(bp.subnets[2], usage, notes)).toMatchObject({
      size: 16,
      usable: 14,
      used: 2, // gateway + web1
      reserved: 1,
      free: 11,
      conflicts: 0,
      enumerated: true,
    });
    expect(summarizeSubnet(bp.subnets[0], usage, notes)).toMatchObject({ usable: 254, used: 2, free: 252, conflicts: 1 });
  });

  it('lists only notable addresses of a big subnet, with exact counts', () => {
    const big = buildBlueprint('pve1', [{ iface: 'vmbr9', type: 'bridge', cidr: '10.64.0.1/16' }], []);
    const rows = subnetAddresses(big.subnets[0], addressUsage(big), new Map());
    expect(rows.map((r) => r.address)).toEqual(['10.64.0.1']);
    expect(summarizeSubnet(big.subnets[0], addressUsage(big), new Map())).toMatchObject({
      usable: 65534,
      used: 1,
      free: 65533,
      enumerated: false,
    });
  });
});

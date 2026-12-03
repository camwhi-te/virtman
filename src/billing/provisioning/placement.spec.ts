import { freeIn } from '../../hosts/network/ip-pools.service.js';
import type { NetworkBlueprint } from '../../hosts/network/blueprint.js';
import { cloneConfigParams } from '../../vms/vm-config.js';
import { rankHosts, type HostCandidate } from './placement.service.js';

const host = (name: string, freeMemoryMib: number, freeAddresses: number): HostCandidate => ({
  hostId: name, hostName: name, template: { vmid: 9000, storage: null }, freeMemoryMib, totalMemoryMib: 65536, freeAddresses,
});

describe('rankHosts', () => {
  it('keeps hosts with room, most free memory first', () => {
    const ranked = rankHosts([host('a', 4096, 5), host('b', 16384, 1), host('c', 512, 10), host('d', 16384, 0)], { imageId: 'i', memoryMib: 1024, ipv4: 1 });
    expect(ranked.map((h) => h.hostName)).toEqual(['b', 'a']);
  });
});

describe('freeIn', () => {
  const blueprint = (guestAddress: string): NetworkBlueprint => ({
    node: 'pve', scannedAt: '', interfaces: [], subnets: [{ cidr: '203.0.113.0/29', interface: 'vmbr1', gateway: null, hostAddress: '203.0.113.1', source: 'host' }],
    guests: [{ vmid: 100, type: 'qemu', name: 'x', status: 'running', nics: [{ id: 'net0', bridge: 'vmbr1', vlan: null, mac: null, dhcp: false, gateway: null, addresses: [{ address: `${guestAddress}/29`, source: 'config' }] }], otherAddresses: [] }],
    warnings: [],
  });

  it('skips the network, broadcast, gateway, used and noted addresses', () => {
    expect(freeIn({ cidr: '203.0.113.0/29', gateway: '203.0.113.1' }, blueprint('203.0.113.3'), new Set(['203.0.113.5']), 10)).toEqual(['203.0.113.2', '203.0.113.4', '203.0.113.6']);
  });

  it('stops at the limit', () => {
    expect(freeIn({ cidr: '203.0.113.0/29', gateway: '203.0.113.1' }, blueprint('203.0.113.3'), new Set(), 1)).toEqual(['203.0.113.2']);
  });
});

describe('cloneConfigParams', () => {
  const template = { name: 'debian-13', scsi0: 'local:base-9000-disk-0,size=4G', ide2: 'local:vm-9000-cloudinit,media=cdrom', net0: 'virtio=BC:24:11:00:00:01,bridge=vmbr0', net1: 'virtio=BC:24:11:00:00:02,bridge=vmbr9', ipconfig1: 'ip=dhcp' };
  const spec = {
    name: 'web1', cores: 2, memoryMib: 2048, diskGib: 40, ciuser: 'debian', password: null, sshKeys: 'ssh-ed25519 AAAA a@b\nssh-rsa BBBB c@d',
    nics: [{ bridge: 'vmbr1', vlan: 10, ipv4: '203.0.113.2/28', gateway: '203.0.113.1' }],
    description: 'Order x',
  };

  it("replaces the template's NICs (no shared MACs) and sets cloud-init", () => {
    const params = cloneConfigParams(template, spec, 'local');
    expect(params).toMatchObject({ name: 'web1', cores: 2, memory: 2048, ciuser: 'debian', net0: 'virtio,bridge=vmbr1,firewall=1,tag=10', ipconfig0: 'ip=203.0.113.2/28,gw=203.0.113.1', delete: 'net1,ipconfig1' });
    expect(params.cipassword).toBeUndefined();
    expect(params.net0).not.toContain('BC:24');
    expect(decodeURIComponent(String(params.sshkeys))).toBe(spec.sshKeys);
    expect(String(params.sshkeys)).not.toMatch(/[ \n]/);
  });

  it("adds a cloud-init drive when the template hasn't one", () => {
    const { ide2: _cd, ...bare } = template;
    expect(cloneConfigParams(bare, spec, 'local-lvm')).toMatchObject({ ide0: 'local-lvm:cloudinit' });
    expect(() => cloneConfigParams(bare, spec, null)).toThrow(/cloud-init/);
  });
});

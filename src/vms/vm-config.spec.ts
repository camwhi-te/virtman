import { bootDiskOf, createParams, freeIdeSlot, sizeToMib, summarizeConfig, updateParams } from './vm-config.js';
import { createVmSchema, updateVmSchema } from './vms.schemas.js';

const HOST = '6f1c2f43-9c1a-4d65-8a55-0f0f6c7a1b2c';
const OWNER = '0b6e7f1a-3c2d-4e5f-8a9b-1c2d3e4f5a6b';

describe('vm-config', () => {
  const config = {
    name: 'web1',
    cores: 2,
    sockets: 1,
    memory: '2048',
    ostype: 'l26',
    agent: 'enabled=1,fstrim_cloned_disks=1',
    kvm: 0,
    onboot: 1,
    boot: 'order=scsi0;ide2;net0',
    scsi0: 'local-lvm:vm-100-disk-0,iothread=1,size=32G',
    ide2: 'local:iso/debian-13.iso,media=cdrom,size=600M',
    ide0: 'local-lvm:vm-100-cloudinit,media=cdrom',
    net0: 'virtio=bc:24:11:8b:d4:9e,bridge=vmbr1,firewall=1,tag=20',
    ipconfig0: 'ip=203.0.113.10/28,gw=203.0.113.1',
    description: 'customer 42\n',
  };

  it('summarizes a config', () => {
    expect(summarizeConfig(config)).toEqual({
      name: 'web1',
      cores: 2,
      sockets: 1,
      memoryMib: 2048,
      bootDisk: 'scsi0',
      storage: 'local-lvm',
      diskMib: 32 * 1024,
      kvm: false,
      ostype: 'l26',
      onboot: true,
      agent: true,
      iso: 'local:iso/debian-13.iso',
      cloudInit: true,
      nics: [
        { id: 'net0', model: 'virtio', mac: 'BC:24:11:8B:D4:9E', bridge: 'vmbr1', vlan: 20, firewall: true, ipv4: '203.0.113.10/28', gateway: '203.0.113.1', dhcp: false },
      ],
      description: 'customer 42',
    });
  });

  it('uses Proxmox defaults for what a config leaves out', () => {
    expect(summarizeConfig({ net0: 'e1000=AA:BB:CC:DD:EE:FF,bridge=vmbr0' }, { name: 'x', maxdisk: 8 * 1024 ** 3 })).toMatchObject({
      name: 'x', cores: 1, sockets: 1, memoryMib: 512, kvm: true, onboot: false, agent: false, bootDisk: null, diskMib: 8192, iso: null, cloudInit: false,
    });
  });

  it('finds the boot disk without a boot order, skipping CD and cloud-init drives', () => {
    expect(bootDiskOf({ ide0: 'local:cloudinit', ide2: 'none,media=cdrom', virtio1: 'local:1/a.raw,size=1G', sata0: 'local:1/b.raw,size=1G' })).toBe('virtio1');
    expect(bootDiskOf({ bootdisk: 'sata0', sata0: 'local:1/b.raw,size=1G', scsi0: 'x:y,size=1G' })).toBe('sata0');
  });

  it('converts sizes', () => {
    expect([sizeToMib('32G'), sizeToMib('512M'), sizeToMib('1T'), sizeToMib('2048K'), sizeToMib('nope')]).toEqual([32768, 512, 1048576, 2, 0]);
  });

  it('builds create parameters', () => {
    const body = createVmSchema.parse({
      hostId: HOST, ownerId: OWNER, name: 'web2', storage: 'local', bridge: 'vmbr2', vlan: 30, iso: 'local:iso/debian.iso',
      kvm: false, ipMode: 'static', ipv4: '203.0.113.12/28', gateway: '203.0.113.1', memoryMib: 2048, diskGib: 20,
    });
    expect(createParams(body, 105)).toEqual({
      vmid: 105, name: 'web2', cores: 1, sockets: 1, memory: 2048, ostype: 'l26', kvm: false, onboot: false,
      agent: 'enabled=1', scsihw: 'virtio-scsi-single', scsi0: 'local:20,iothread=1',
      ide2: 'local:iso/debian.iso,media=cdrom', ide0: 'local:cloudinit',
      ipconfig0: 'ip=203.0.113.12/28,gw=203.0.113.1', net0: 'virtio,bridge=vmbr2,tag=30,firewall=1',
      boot: 'order=scsi0;ide2;net0', description: undefined,
    });
  });

  it('sends only what changed, keeping the NIC model, MAC and other options', () => {
    const body = updateVmSchema.parse({ cores: 2, memoryMib: 4096, bridge: 'vmbr0', vlan: null, ipMode: 'dhcp', description: '', iso: null });
    expect(updateParams(config, body)).toEqual({
      memory: 4096,
      net0: 'virtio=bc:24:11:8b:d4:9e,bridge=vmbr0,firewall=1',
      ipconfig0: 'ip=dhcp',
      ide2: 'none,media=cdrom',
      delete: 'description',
    });
  });

  it('removes ipconfig0 when cloud-init is turned off', () => {
    expect(updateParams(config, updateVmSchema.parse({ ipMode: 'none' }))).toEqual({ delete: 'ipconfig0' });
  });

  it("doesn't take the cloud-init drive for the CD", () => {
    const cfg = { ide0: 'local:102/vm-102-cloudinit.qcow2,media=cdrom', scsi0: 'local:102/vm-102-disk-0.raw,size=1G' };
    expect(summarizeConfig(cfg)).toMatchObject({ iso: null, cloudInit: true });
    expect(updateParams(cfg, updateVmSchema.parse({ iso: 'local:iso/a.iso' }))).toEqual({ ide2: 'local:iso/a.iso,media=cdrom' });
  });

  it('finds a free IDE slot', () => {
    expect(freeIdeSlot({ ide0: 'x', ide2: 'y' })).toBe('ide1');
    expect(freeIdeSlot({ ide0: 1, ide1: 1, ide2: 1, ide3: 1 })).toBeNull();
  });
});

describe('VM schemas', () => {
  const base = { hostId: HOST, ownerId: OWNER, name: 'web1', storage: 'local', bridge: 'vmbr0' };

  it('refuses values that would add options to a Proxmox option string', () => {
    for (const bad of [{ bridge: 'vmbr0,tag=5' }, { storage: 'local,format=raw' }, { iso: 'local:iso/a.iso,media=disk' }, { name: 'a,b' }]) {
      expect(createVmSchema.safeParse({ ...base, ...bad }).success).toBe(false);
    }
  });

  it('needs an address for a static IP', () => {
    const result = createVmSchema.safeParse({ ...base, ipMode: 'static' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path).toEqual(['ipv4']);
  });

  it('normalises a static address', () => {
    expect(createVmSchema.parse({ ...base, ipMode: 'static', ipv4: ' 203.0.113.10/28 ' }).ipv4).toBe('203.0.113.10/28');
  });

  it('refuses an empty update', () => {
    expect(updateVmSchema.safeParse({}).success).toBe(false);
  });
});

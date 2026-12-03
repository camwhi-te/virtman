/** One NIC of a VM (src/vms/vm-config.ts). */
export interface VmNic {
  id: string
  model: string | null
  mac: string | null
  bridge: string | null
  vlan: number | null
  firewall: boolean
  ipv4: string | null
  gateway: string | null
  dhcp: boolean
}

/**
 * A VM as both areas see it: the machine itself (OwnedVmView in
 * src/vms/vms.service.ts). The admin area's AdminVm adds its host, owner and
 * notes. Shared components take this type, so they work in either area.
 */
export interface Vm {
  id: string
  vmid: number
  name: string
  status: string
  template: boolean
  cores: number
  sockets: number
  memoryMib: number
  bootDisk: string | null
  storage: string | null
  diskMib: number
  kvm: boolean
  ostype: string | null
  onboot: boolean
  agent: boolean
  iso: string | null
  cloudInit: boolean
  nics: VmNic[]
  uptime: number
  cpuUsage: number
  memoryUsedMib: number
  /** Set while billing has it switched off (unpaid or cancelled); it can't be started until then. */
  suspendedAt: string | null
  suspendReason: "unpaid" | "cancelled" | null
  lastSyncedAt: string
  createdAt: string
  updatedAt: string
}

export type PowerAction = "start" | "shutdown" | "stop" | "reboot"

/** Sorts every VM list offers; an area adds its own (host, owner). */
export const VM_BASE_SORTS = ["name", "vmid", "status", "memoryMib", "updatedAt"] as const

export const OSTYPES = [
  { value: "l26", label: "Linux (6.x – 2.6 kernel)" },
  { value: "l24", label: "Linux (2.4 kernel)" },
  { value: "win11", label: "Windows 11 / Server 2022+" },
  { value: "win10", label: "Windows 10 / Server 2016–2019" },
  { value: "win8", label: "Windows 8 / Server 2012" },
  { value: "win7", label: "Windows 7 / Server 2008 R2" },
  { value: "wvista", label: "Windows Vista" },
  { value: "w2k8", label: "Windows Server 2008" },
  { value: "w2k3", label: "Windows Server 2003" },
  { value: "w2k", label: "Windows 2000" },
  { value: "wxp", label: "Windows XP" },
  { value: "solaris", label: "Solaris" },
  { value: "other", label: "Other" },
] as const

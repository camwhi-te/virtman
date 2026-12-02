import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"

import { api, queryString } from "@/lib/api"
import type { Page } from "@/lib/list-params"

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

/** A QEMU VM from virtman's mirror (src/vms/vms.service.ts). */
export interface Vm {
  id: string
  hostId: string
  hostName: string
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
  description: string | null
  uptime: number
  cpuUsage: number
  memoryUsedMib: number
  lastSyncedAt: string
  createdAt: string
  updatedAt: string
}

export interface SyncResult {
  hostId: string
  hostName: string
  ok: boolean
  error: string | null
  syncedAt: string
  total: number
  added: number
  removed: number
  changed: number
}

export interface SyncStatus {
  intervalMinutes: number
  hosts: {
    hostId: string
    hostName: string
    enabled: boolean
    syncedAt: string | null
    ok: boolean | null
    error: string | null
  }[]
}

export interface VmOptions {
  node: string
  nextVmid: number
  storages: { storage: string; type: string; total: number; avail: number }[]
  isos: { volid: string; size: number }[]
  bridges: {
    name: string
    cidr: string | null
    comments: string | null
    vlanAware: boolean
  }[]
}

export interface VmLogEntry {
  id: string
  event: string
  vmId: string
  vmid: number
  vmName: string
  hostId: string
  hostName: string
  actorId: string | null
  actorEmail: string | null
  via: "admin" | "cli" | "sync"
  details: Record<string, unknown> | null
  ip: string | null
  userAgent: string | null
  createdAt: string
}

export const VM_SORTS = [
  "name",
  "vmid",
  "status",
  "memoryMib",
  "host",
  "updatedAt",
] as const
export type VmSort = (typeof VM_SORTS)[number]
export const VM_FILTERS = ["hostId", "status"] as const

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

export type PowerAction = "start" | "shutdown" | "stop" | "reboot"
export type IpMode = "none" | "dhcp" | "static"

type Query = Record<string, string | number | undefined>

export const adminVmKeys = {
  all: ["admin", "vms"] as const,
  list: (query: Query) => ["admin", "vms", "list", query] as const,
  sync: (hostId?: string) => ["admin", "vms", "sync", hostId ?? "all"] as const,
  detail: (id: string) => ["admin", "vms", "detail", id] as const,
  auditLog: (id: string, query: Query) =>
    ["admin", "vms", "detail", id, "audit-log", query] as const,
  options: (hostId: string) => ["admin", "vms", "options", hostId] as const,
}

const base = (id: string) => `/admin/vms/${encodeURIComponent(id)}`

export function useAdminVms(query: Query) {
  return useQuery({
    queryKey: adminVmKeys.list(query),
    queryFn: () => api<Page<Vm>>(`/admin/vms${queryString(query)}`),
    placeholderData: keepPreviousData,
  })
}

export function useAdminVm(id: string) {
  return useQuery({
    queryKey: adminVmKeys.detail(id),
    queryFn: async () => (await api<{ vm: Vm }>(base(id))).vm,
  })
}

export function useVmAuditLog(id: string, query: Query) {
  return useQuery({
    queryKey: adminVmKeys.auditLog(id, query),
    queryFn: () =>
      api<Page<VmLogEntry>>(`${base(id)}/audit-log${queryString(query)}`),
    placeholderData: keepPreviousData,
  })
}

/** Each host's last sync, and the background interval. Refreshed every minute to keep "synced … ago" honest. */
export function useVmSyncStatus(hostId?: string) {
  return useQuery({
    queryKey: adminVmKeys.sync(hostId),
    queryFn: () => api<SyncStatus>(`/admin/vms/sync${queryString({ hostId })}`),
    refetchInterval: 60_000,
  })
}

/** Storages, ISOs, bridges and the next VMID on a host, read from Proxmox. */
export function useVmOptions(hostId: string | undefined) {
  return useQuery({
    queryKey: adminVmKeys.options(hostId ?? ""),
    queryFn: async () =>
      (
        await api<{ options: VmOptions }>(
          `/admin/hosts/${encodeURIComponent(hostId!)}/vm-options`
        )
      ).options,
    enabled: !!hostId,
    staleTime: 30_000,
  })
}

/** After any change, everything under admin/vms is stale. */
function useInvalidate() {
  const queryClient = useQueryClient()
  return () => void queryClient.invalidateQueries({ queryKey: adminVmKeys.all })
}

/** "Sync now": one host, or every enabled host. */
export function useSyncVms() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (hostId?: string) =>
      api<{ results: SyncResult[] }>("/admin/vms/sync", {
        method: "POST",
        body: hostId ? { hostId } : {},
      }),
    onSettled: () => invalidate(),
  })
}

export interface VmInput {
  hostId: string
  vmid?: number
  name: string
  cores: number
  sockets: number
  memoryMib: number
  diskGib: number
  storage: string
  bridge: string
  vlan: number | null
  iso: string | null
  ostype: string
  kvm: boolean
  onboot: boolean
  agent: boolean
  ipMode: IpMode
  ipv4: string | null
  gateway: string | null
  description: string | null
  start: boolean
}

export function useCreateVm() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (input: VmInput) =>
      api<{ vm: Vm; startError: string | null }>("/admin/vms", {
        method: "POST",
        body: { ...input },
      }),
    onSuccess: () => invalidate(),
  })
}

export type VmChanges = Partial<
  Omit<VmInput, "hostId" | "vmid" | "storage" | "start">
>

export function useUpdateVm(id: string) {
  const queryClient = useQueryClient()
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (changes: VmChanges) =>
      api<{ vm: Vm; pending: string[] }>(base(id), {
        method: "PATCH",
        body: { ...changes },
      }),
    onSuccess: ({ vm }) => {
      queryClient.setQueryData(adminVmKeys.detail(id), vm)
      invalidate()
    },
  })
}

export function useVmPower(id: string) {
  const queryClient = useQueryClient()
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (action: PowerAction) =>
      api<{ vm: Vm; done: boolean }>(`${base(id)}/power`, {
        method: "POST",
        body: { action },
      }),
    onSuccess: ({ vm }) => queryClient.setQueryData(adminVmKeys.detail(id), vm),
    // A failed action may still have changed the VM's state.
    onSettled: () => invalidate(),
  })
}

export function useDeleteVm() {
  const queryClient = useQueryClient()
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (id: string) => api(base(id), { method: "DELETE" }),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: adminVmKeys.detail(id) })
      invalidate()
    },
  })
}

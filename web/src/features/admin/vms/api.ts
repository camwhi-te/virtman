import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"

import { useInvalidateVms, useVm, useVms, vmKeys } from "@/features/vms/api"
import { adminVmScope } from "@/features/vms/scope"
import type { Vm } from "@/features/vms/types"
import { api, queryString } from "@/lib/api"
import type { Page } from "@/lib/list-params"

export { OSTYPES, type PowerAction, type VmNic } from "@/features/vms/types"

/** A VM as the admin area sees it: the shared Vm plus its host, owner and notes (VmView in src/vms/vms.service.ts). */
export interface AdminVm extends Vm {
  hostId: string
  hostName: string
  /** Null: nobody has been given it yet. */
  ownerId: string | null
  ownerEmail: string | null
  description: string | null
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
  via: "admin" | "client" | "cli" | "sync"
  details: Record<string, unknown> | null
  ip: string | null
  userAgent: string | null
  createdAt: string
}

export const VM_SORTS = ["name", "vmid", "status", "memoryMib", "host", "owner", "updatedAt"] as const
export type VmSort = (typeof VM_SORTS)[number]

export type IpMode = "none" | "dhcp" | "static"

type Query = Record<string, string | number | undefined>

export const adminVmKeys = {
  all: adminVmScope.key,
  list: (query: Query) => vmKeys.list(adminVmScope, query),
  sync: (hostId?: string) => ["admin", "vms", "sync", hostId ?? "all"] as const,
  detail: (id: string) => vmKeys.detail(adminVmScope, id),
  auditLog: (id: string, query: Query) =>
    ["admin", "vms", "detail", id, "audit-log", query] as const,
  options: (hostId: string) => ["admin", "vms", "options", hostId] as const,
}

const base = (id: string) => `/admin/vms/${encodeURIComponent(id)}`

export const useAdminVms = (query: Query) => useVms<AdminVm>(adminVmScope, query)

export const useAdminVm = (id: string) => useVm<AdminVm>(adminVmScope, id)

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
const useInvalidate = () => useInvalidateVms(adminVmScope)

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
  /** Who the VM is for: required, every VM virtman makes belongs to someone. */
  ownerId: string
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
      api<{ vm: AdminVm; startError: string | null }>("/admin/vms", {
        method: "POST",
        body: { ...input },
      }),
    onSuccess: () => invalidate(),
  })
}

export type VmChanges = Partial<
  Omit<VmInput, "hostId" | "ownerId" | "vmid" | "storage" | "start">
>

export function useUpdateVm(id: string) {
  const queryClient = useQueryClient()
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (changes: VmChanges) =>
      api<{ vm: AdminVm; pending: string[] }>(base(id), {
        method: "PATCH",
        body: { ...changes },
      }),
    onSuccess: ({ vm }) => {
      queryClient.setQueryData(adminVmKeys.detail(id), vm)
      invalidate()
    },
  })
}

/** Gives the VM to a user, or unassigns it (null). Nothing changes on Proxmox. */
export function useAssignVmOwner(id: string) {
  const queryClient = useQueryClient()
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (ownerId: string | null) =>
      api<{ vm: AdminVm }>(`${base(id)}/owner`, { method: "PUT", body: { ownerId } }),
    onSuccess: ({ vm }) => {
      queryClient.setQueryData(adminVmKeys.detail(id), vm)
      invalidate()
    },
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

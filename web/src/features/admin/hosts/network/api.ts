import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"

import { api, queryString } from "@/lib/api"
import type { Page } from "@/lib/list-params"
import { adminHostKeys } from "../api"

// Mirrors src/hosts/network/blueprint.ts and host-network.service.ts.

export interface NetInterface {
  name: string
  type: string
  active: boolean
  cidr: string | null
  gateway: string | null
  ports: string[]
  vlanAware: boolean
  vlanId: number | null
  vlanRawDevice: string | null
  comments: string | null
}

export interface Subnet {
  cidr: string
  interface: string | null
  gateway: string | null
  hostAddress: string | null
  source: "host" | "guests"
  prefix: number
  size: number
  usable: number
  used: number
  reserved: number
  free: number
  conflicts: number
  enumerated: boolean
}

export interface GuestAddress {
  address: string
  source: "config" | "runtime"
}

export interface GuestNic {
  id: string
  bridge: string | null
  vlan: number | null
  mac: string | null
  dhcp: boolean
  gateway: string | null
  addresses: GuestAddress[]
}

export interface Guest {
  vmid: number
  type: "qemu" | "lxc"
  name: string | null
  status: string
  nics: GuestNic[]
  otherAddresses: GuestAddress[]
}

export interface HostNetwork {
  node: string
  scannedAt: string
  interfaces: NetInterface[]
  subnets: Subnet[]
  guests: Guest[]
  warnings: string[]
}

export type AddressUser =
  | { kind: "node"; interface: string }
  | { kind: "gateway"; subnet: string }
  | {
      kind: "qemu" | "lxc"
      vmid: number
      name: string | null
      nic: string | null
      source: "config" | "runtime"
    }

export type AddressStatus =
  | "network"
  | "broadcast"
  | "gateway"
  | "host"
  | "guest"
  | "conflict"
  | "reserved"
  | "free"

export interface AddressRow {
  address: string
  subnet: string
  interface: string | null
  status: AddressStatus
  users: AddressUser[]
  reserved: boolean
  note: string | null
  noteUpdatedAt: string | null
}

export const IP_SORTS = ["address"] as const
export const IP_FILTERS = ["subnet", "status"] as const

type Query = Record<string, string | number | undefined>

export const networkKeys = {
  network: (id: string) => [...adminHostKeys.detail(id), "network"] as const,
  ips: (id: string, query: Query) =>
    [...adminHostKeys.detail(id), "ips", query] as const,
  pools: (id: string) => [...adminHostKeys.detail(id), "ip-pools"] as const,
}

const base = (id: string) => `/admin/hosts/${encodeURIComponent(id)}`

export function useHostNetwork(id: string) {
  return useQuery({
    queryKey: networkKeys.network(id),
    queryFn: async () =>
      (await api<{ network: HostNetwork | null }>(`${base(id)}/network`))
        .network,
  })
}

export function useHostIps(id: string, query: Query, enabled: boolean) {
  return useQuery({
    queryKey: networkKeys.ips(id, query),
    queryFn: () =>
      api<Page<AddressRow>>(`${base(id)}/ips${queryString(query)}`),
    placeholderData: keepPreviousData,
    enabled,
  })
}

/** A scan or an address change makes the blueprint's counts and the IP lists stale. */
function useInvalidate(id: string) {
  const queryClient = useQueryClient()
  return () =>
    void queryClient.invalidateQueries({ queryKey: adminHostKeys.detail(id) })
}

export function useScanNetwork(id: string) {
  const queryClient = useQueryClient()
  const invalidate = useInvalidate(id)
  return useMutation({
    mutationFn: async () =>
      (
        await api<{ network: HostNetwork }>(`${base(id)}/network/scan`, {
          method: "POST",
        })
      ).network,
    onSuccess: (network) => {
      queryClient.setQueryData(networkKeys.network(id), network)
      invalidate()
    },
  })
}

export function useUpdateIp(id: string) {
  const invalidate = useInvalidate(id)
  return useMutation({
    mutationFn: ({
      address,
      ...body
    }: {
      address: string
      reserved?: boolean
      note?: string | null
    }) =>
      api<{ ip: AddressRow }>(
        `${base(id)}/ips/${encodeURIComponent(address)}`,
        { method: "PATCH", body }
      ),
    onSuccess: () => invalidate(),
  })
}

/** A subnet the store hands addresses out of (src/hosts/network/ip-pools.service.ts IpPoolView). */
export interface IpPool {
  hostId: string
  cidr: string
  bridge: string
  vlan: number | null
  gateway: string
  enabled: boolean
  /** Addresses free to hand out, by the last scan; null if never scanned. */
  free: number | null
  createdAt: string
  updatedAt: string
}

export interface IpPoolInput {
  cidr: string
  bridge: string
  vlan: number | null
  gateway: string
  enabled: boolean
}

export function useIpPools(id: string) {
  return useQuery({
    queryKey: networkKeys.pools(id),
    queryFn: async () => (await api<{ pools: IpPool[] }>(`${base(id)}/ip-pools`)).pools,
  })
}

/** Adds a pool, or changes the one with the same CIDR. */
export function usePutIpPool(id: string) {
  const invalidate = useInvalidate(id)
  return useMutation({
    mutationFn: (pool: IpPoolInput) =>
      api<{ pool: IpPool }>(`${base(id)}/ip-pools`, { method: "PUT", body: { ...pool } }),
    onSuccess: () => invalidate(),
  })
}

export function useRemoveIpPool(id: string) {
  const invalidate = useInvalidate(id)
  return useMutation({
    mutationFn: (cidr: string) =>
      api(`${base(id)}/ip-pools${queryString({ cidr })}`, { method: "DELETE" }),
    onSuccess: () => invalidate(),
  })
}

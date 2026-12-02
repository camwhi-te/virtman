import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"

import { api, ApiError, queryString } from "@/lib/api"
import type { Page } from "@/lib/list-params"

/** A Proxmox host as the admin area sees it (src/hosts/hosts.service.ts): never the token secret. */
export interface Host {
  id: string
  name: string
  url: string
  tokenId: string
  fingerprint: string | null
  enabled: boolean
  notes: string | null
  tags: string[]
  lastCheckAt: string | null
  lastCheckOk: boolean | null
  lastCheckCode: string | null
  lastCheckError: string | null
  pveVersion: string | null
  nodeName: string | null
  clusterName: string | null
  createdAt: string
  updatedAt: string
}

export type CheckResult =
  | {
      ok: true
      at: string
      version: string
      release: string | null
      node: string | null
      cluster: string | null
    }
  | {
      ok: false
      at: string
      code: string
      message: string
      fingerprint?: string
    }

export type FailedCheck = Extract<CheckResult, { ok: false }>

export interface Certificate {
  fingerprint: string
  trusted: boolean
  trustError: string | null
  subject: string | null
  issuer: string | null
  subjectAltName: string | null
  validFrom: string
  validTo: string
}

export interface HostLogEntry {
  id: string
  event: string
  hostId: string
  hostName: string
  actorId: string | null
  actorEmail: string | null
  via: "admin" | "cli"
  details: Record<string, unknown> | null
  ip: string | null
  userAgent: string | null
  createdAt: string
}

export const HOST_SORTS = [
  "name",
  "url",
  "createdAt",
  "updatedAt",
  "lastCheckAt",
] as const
export type HostSort = (typeof HOST_SORTS)[number]
export const HOST_FILTERS = ["tag", "status", "health"] as const

type Query = Record<string, string | number | undefined>

export const adminHostKeys = {
  all: ["admin", "hosts"] as const,
  list: (query: Query) => ["admin", "hosts", "list", query] as const,
  tags: ["admin", "hosts", "tags"] as const,
  detail: (id: string) => ["admin", "hosts", "detail", id] as const,
  auditLog: (id: string, query: Query) =>
    ["admin", "hosts", "detail", id, "audit-log", query] as const,
}

const base = (id: string) => `/admin/hosts/${encodeURIComponent(id)}`

export function useAdminHosts(query: Query) {
  return useQuery({
    queryKey: adminHostKeys.list(query),
    queryFn: () => api<Page<Host>>(`/admin/hosts${queryString(query)}`),
    placeholderData: keepPreviousData,
  })
}

export function useHostTags() {
  return useQuery({
    queryKey: adminHostKeys.tags,
    queryFn: async () =>
      (
        await api<{ tags: { tag: string; hosts: number }[] }>(
          "/admin/hosts/tags"
        )
      ).tags,
  })
}

export function useAdminHost(id: string) {
  return useQuery({
    queryKey: adminHostKeys.detail(id),
    queryFn: async () => (await api<{ host: Host }>(base(id))).host,
  })
}

export function useHostAuditLog(id: string, query: Query) {
  return useQuery({
    queryKey: adminHostKeys.auditLog(id, query),
    queryFn: () =>
      api<Page<HostLogEntry>>(`${base(id)}/audit-log${queryString(query)}`),
    placeholderData: keepPreviousData,
  })
}

/** The certificate an address presents. Nothing is sent to it but the TLS handshake. */
export function useFetchCertificate() {
  return useMutation({
    mutationFn: async (url: string) =>
      (
        await api<{ certificate: Certificate }>(
          `/admin/hosts/certificate${queryString({ url })}`
        )
      ).certificate,
  })
}

/** After any change, everything under admin/hosts is stale: lists, tags, logs. */
function useInvalidate() {
  const queryClient = useQueryClient()
  return () =>
    void queryClient.invalidateQueries({ queryKey: adminHostKeys.all })
}

export interface HostInput {
  name: string
  url: string
  tokenId: string
  tokenSecret: string
  fingerprint: string | null
  notes: string | null
  tags: string[]
  enabled?: boolean
  force?: boolean
}

export function useCreateHost() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (input: HostInput) =>
      api<{ host: Host; check: CheckResult }>("/admin/hosts", {
        method: "POST",
        body: { ...input },
      }),
    onSuccess: () => invalidate(),
  })
}

export type HostChanges = Partial<HostInput>

export function useUpdateHost(id: string) {
  const queryClient = useQueryClient()
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (changes: HostChanges) =>
      api<{ host: Host; check: CheckResult | null }>(base(id), {
        method: "PATCH",
        body: { ...changes },
      }),
    onSuccess: ({ host }) => {
      queryClient.setQueryData(adminHostKeys.detail(id), host)
      invalidate()
    },
  })
}

export function useTestHost(id: string) {
  const queryClient = useQueryClient()
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: () =>
      api<{ host: Host; check: CheckResult }>(`${base(id)}/test`, {
        method: "POST",
      }),
    onSuccess: ({ host }) => {
      queryClient.setQueryData(adminHostKeys.detail(id), host)
      invalidate()
    },
  })
}

export function useDeleteHost() {
  const queryClient = useQueryClient()
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (id: string) => api(base(id), { method: "DELETE" }),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: adminHostKeys.detail(id) })
      invalidate()
    },
  })
}

/** The failed connection check in a 422 from create/update, or null for any other error. */
export function failedCheck(error: unknown): FailedCheck | null {
  if (!(error instanceof ApiError) || error.status !== 422) return null
  const check = (error.body as { check?: CheckResult } | null)?.check
  return check && !check.ok ? check : null
}

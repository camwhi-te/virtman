import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { authKeys, type Session, type User, type UserRole } from "@/features/auth/api"
import { api, queryString } from "@/lib/api"
import type { Page } from "@/lib/list-params"

/** A user as the admin area sees them (src/accounts/accounts.service.ts). */
export interface AdminUser extends User {
  activeSessions: number
  lastActiveAt: string | null
}

export interface SessionLogEntry {
  id: string
  event: string
  userId: string | null
  email: string | null
  sessionId: string | null
  method: string | null
  reason: string | null
  ip: string | null
  userAgent: string | null
  details: Record<string, unknown> | null
  createdAt: string
}

export interface AuditLogEntry {
  id: string
  event: string
  userId: string
  email: string
  actorId: string | null
  actorEmail: string | null
  via: "admin" | "cli" | "register"
  details: Record<string, unknown> | null
  ip: string | null
  userAgent: string | null
  createdAt: string
}

export const USER_SORTS = ["email", "role", "createdAt", "updatedAt"] as const
export type UserSort = (typeof USER_SORTS)[number]
export const USER_FILTERS = ["role", "status"] as const

export const LOG_SORTS = ["createdAt", "event"] as const
export type LogSort = (typeof LOG_SORTS)[number]
export const LOG_FILTERS = ["event"] as const

type Query = Record<string, string | number | undefined>

export const adminUserKeys = {
  all: ["admin", "users"] as const,
  list: (query: Query) => ["admin", "users", "list", query] as const,
  detail: (id: string) => ["admin", "users", "detail", id] as const,
  sessions: (id: string) => ["admin", "users", "detail", id, "sessions"] as const,
  sessionLog: (id: string, query: Query) => ["admin", "users", "detail", id, "session-log", query] as const,
  auditLog: (id: string, query: Query) => ["admin", "users", "detail", id, "audit-log", query] as const,
}

const base = (id: string) => `/admin/users/${encodeURIComponent(id)}`

export function useAdminUsers(query: Query) {
  return useQuery({
    queryKey: adminUserKeys.list(query),
    queryFn: () => api<Page<AdminUser>>(`/admin/users${queryString(query)}`),
    placeholderData: keepPreviousData,
  })
}

export function useAdminUser(id: string) {
  return useQuery({
    queryKey: adminUserKeys.detail(id),
    queryFn: async () => (await api<{ user: AdminUser }>(base(id))).user,
  })
}

export function useUserSessions(id: string) {
  return useQuery({
    queryKey: adminUserKeys.sessions(id),
    queryFn: async () => (await api<{ sessions: Session[] }>(`${base(id)}/sessions`)).sessions,
  })
}

export function useUserSessionLog(id: string, query: Query) {
  return useQuery({
    queryKey: adminUserKeys.sessionLog(id, query),
    queryFn: () => api<Page<SessionLogEntry>>(`${base(id)}/session-log${queryString(query)}`),
    placeholderData: keepPreviousData,
  })
}

export function useUserAuditLog(id: string, query: Query) {
  return useQuery({
    queryKey: adminUserKeys.auditLog(id, query),
    queryFn: () => api<Page<AuditLogEntry>>(`${base(id)}/audit-log${queryString(query)}`),
    placeholderData: keepPreviousData,
  })
}

/**
 * After any change: everything under admin/users is stale (lists, counts,
 * logs), and so is the signed-in user when they changed themselves.
 */
function useInvalidate() {
  const queryClient = useQueryClient()
  return (id?: string) => {
    void queryClient.invalidateQueries({ queryKey: adminUserKeys.all })
    const me = queryClient.getQueryData<User | null>(authKeys.me)
    if (id && me?.id === id) {
      void queryClient.invalidateQueries({ queryKey: authKeys.me })
      void queryClient.invalidateQueries({ queryKey: authKeys.sessions })
    }
  }
}

export interface CreateUserInput {
  email: string
  password: string
  role: UserRole
}

export function useCreateUser() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (input: CreateUserInput) =>
      api<{ user: AdminUser }>("/admin/users", { method: "POST", body: { ...input } }),
    onSuccess: () => invalidate(),
  })
}

export interface UpdateUserInput {
  email?: string
  role?: UserRole
  disabled?: boolean
}

export function useUpdateUser(id: string) {
  const queryClient = useQueryClient()
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (input: UpdateUserInput) =>
      api<{ user: AdminUser }>(base(id), { method: "PATCH", body: { ...input } }),
    onSuccess: ({ user }) => {
      queryClient.setQueryData(adminUserKeys.detail(id), user)
      invalidate(id)
    },
  })
}

export function useSetPassword(id: string) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (password: string) => api(`${base(id)}/password`, { method: "PUT", body: { password } }),
    onSuccess: () => invalidate(id),
  })
}

export function useDeleteUser() {
  const queryClient = useQueryClient()
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (id: string) => api(base(id), { method: "DELETE" }),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: adminUserKeys.detail(id) })
      invalidate()
    },
  })
}

export function useRevokeUserSession(id: string) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (sessionId: string) =>
      api(`${base(id)}/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" }),
    onSuccess: () => invalidate(id),
  })
}

export function useRevokeAllUserSessions(id: string) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: () => api(`${base(id)}/sessions`, { method: "DELETE" }),
    onSuccess: () => invalidate(id),
  })
}

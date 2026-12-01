import {
  useMutation,
  useQuery,
  useSuspenseQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query"

import { api, isUnauthorized } from "@/lib/api"
import type { RegisterInput, SignInInput } from "./schemas"

export type UserRole = "user" | "admin"

export interface User {
  id: string
  email: string
  role: UserRole
  emailVerifiedAt: string | null
  disabledAt: string | null
  createdAt: string
  updatedAt: string
}

export interface Session {
  id: string
  current: boolean
  createdAt: string
  lastActiveAt: string
  expiresAt: string
  ip: string | null
  userAgent: string | null
}

export const authKeys = {
  me: ["auth", "me"] as const,
  sessions: ["auth", "sessions"] as const,
}

/** The signed-in user, or null when signed out. */
export function useCurrentUser() {
  return useQuery({
    queryKey: authKeys.me,
    queryFn: async (): Promise<User | null> => {
      try {
        return (await api<{ user: User }>("/auth/me")).user
      } catch (error) {
        if (isUnauthorized(error)) return null
        throw error
      }
    },
    staleTime: 5 * 60_000,
  })
}

/** Forgets everything cached for the previous user. */
export function clearSession(queryClient: QueryClient) {
  queryClient.removeQueries({
    predicate: (q) => !(q.queryKey[0] === "auth" && q.queryKey[1] === "me"),
  })
  queryClient.setQueryData(authKeys.me, null)
}

function useSignedIn() {
  const queryClient = useQueryClient()
  return ({ user }: { user: User }) => {
    queryClient.clear()
    queryClient.setQueryData(authKeys.me, user)
  }
}

export function useSignIn() {
  const onSuccess = useSignedIn()
  return useMutation({
    mutationFn: (input: SignInInput) =>
      api<{ user: User; mfaRequired: boolean }>("/auth/sign-in", {
        method: "POST",
        body: { ...input },
      }),
    onSuccess,
  })
}

export function useRegister() {
  const onSuccess = useSignedIn()
  return useMutation({
    mutationFn: (input: RegisterInput) =>
      api<{ user: User }>("/auth/register", {
        method: "POST",
        body: { ...input },
      }),
    onSuccess,
  })
}

export function useSignOut() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api("/auth/sign-out", { method: "POST" }),
    // Signed out either way: a 401 means the session had already ended.
    onSettled: () => clearSession(queryClient),
  })
}

export function useSignOutEverywhere() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api("/auth/sign-out-everywhere", { method: "POST" }),
    onSuccess: () => clearSession(queryClient),
  })
}

/** Suspends while loading: render inside an AsyncBoundary. */
export function useSessions() {
  return useSuspenseQuery({
    queryKey: authKeys.sessions,
    queryFn: async () =>
      (await api<{ sessions: Session[] }>("/auth/sessions")).sessions,
  })
}

export function useRevokeSession() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      api(`/auth/sessions/${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSuccess: (_data, id) => {
      queryClient.setQueryData<Session[]>(authKeys.sessions, (sessions) =>
        sessions?.filter((s) => s.id !== id)
      )
    },
  })
}

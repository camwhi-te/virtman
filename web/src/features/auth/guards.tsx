import { Navigate, Outlet, useLocation } from "react-router"

import { FullPageError, FullPageLoading } from "@/components/feedback/full-page"
import { useCurrentUser } from "./api"

/** Routes for signed-in users; anyone else goes to sign-in, then back here. */
export function RequireAuth() {
  const { data: user, isPending, isError, error, refetch } = useCurrentUser()
  const location = useLocation()

  if (isPending) return <FullPageLoading />
  if (isError) return <FullPageError error={error} onRetry={() => void refetch()} />
  if (!user) {
    return <Navigate to="/sign-in" replace state={{ from: location.pathname + location.search }} />
  }
  return <Outlet />
}

/**
 * The admin area. Render inside RequireAuth. The API enforces this too (403):
 * the guard only keeps standard users from landing on pages they can't use.
 */
export function RequireAdmin() {
  const { data: user } = useCurrentUser()
  if (user?.role !== "admin") return <Navigate to="/" replace />
  return <Outlet />
}

/** Sign-in and register: a signed-in user goes straight to the app. */
export function RedirectIfSignedIn() {
  const { data: user, isPending } = useCurrentUser()
  if (isPending) return <FullPageLoading />
  if (user) return <Navigate to="/" replace />
  return <Outlet />
}

/** Where to go after signing in: the page that sent them here, if it's ours. */
export function useReturnTo(): string {
  const state = useLocation().state as { from?: unknown } | null
  const from = typeof state?.from === "string" ? state.from : "/"
  return from.startsWith("/") && !from.startsWith("//") ? from : "/"
}

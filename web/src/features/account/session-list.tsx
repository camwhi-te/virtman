import { useNavigate } from "react-router"

import { ItemGroup } from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "@/components/ui/toast"
import { useRevokeSession, useSessions, useSignOut, type Session } from "@/features/auth/api"
import { describeUserAgent } from "@/lib/format"
import { SessionItem } from "./session-item"

/** Every browser signed in to the account. Suspends: render in an AsyncBoundary. */
export function SessionList() {
  const { data: sessions } = useSessions()
  const revoke = useRevokeSession()
  const signOut = useSignOut()
  const navigate = useNavigate()

  const handleSignOut = (session: Session) => {
    if (session.current) {
      signOut.mutate(undefined, {
        onSettled: () => void navigate("/sign-in", { replace: true }),
      })
      return
    }
    revoke.mutate(session.id, {
      onSuccess: () =>
        toast.add({
          title: "Signed out",
          description: `${describeUserAgent(session.userAgent) ?? "That browser"} must sign in again.`,
          type: "success",
        }),
      onError: () =>
        toast.add({ title: "That browser couldn't be signed out", description: "Try again.", type: "error" }),
    })
  }

  return (
    <ItemGroup>
      {sessions.map((session) => (
        <SessionItem
          key={session.id}
          session={session}
          onSignOut={handleSignOut}
          pending={
            session.current ? signOut.isPending : revoke.isPending && revoke.variables === session.id
          }
        />
      ))}
    </ItemGroup>
  )
}

export function SessionListSkeleton() {
  return (
    <div className="flex flex-col gap-4" role="status" aria-label="Loading sessions…">
      <Skeleton className="h-16" />
      <Skeleton className="h-16" />
    </div>
  )
}

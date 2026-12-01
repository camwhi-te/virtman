import { LogOutIcon, MonitorOffIcon } from "lucide-react"

import { SectionError } from "@/components/feedback/section-error"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { ItemGroup } from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { SessionItem } from "@/features/account/session-item"
import { SessionListSkeleton } from "@/features/account/session-list"
import { describeUserAgent } from "@/lib/format"
import { describeAdminError } from "../describe-error"
import { useRevokeAllUserSessions, useRevokeUserSession, useUserSessions, type AdminUser } from "./api"

/** The browsers a user is signed in on, each with a button to sign it out. */
export function UserSessions({ user, isSelf }: { user: AdminUser; isSelf: boolean }) {
  const sessions = useUserSessions(user.id)
  const revoke = useRevokeUserSession(user.id)
  const revokeAll = useRevokeAllUserSessions(user.id)
  const others = sessions.data?.filter((s) => !s.current) ?? []

  const signOutAll = () =>
    revokeAll.mutate(undefined, {
      onSuccess: () => toast.add({ title: "Signed out everywhere", description: user.email, type: "success" }),
      onError: (error) =>
        toast.add({ title: "Couldn't end the sessions", description: describeAdminError(error), type: "error" }),
    })

  return (
    <Card>
      <CardHeader>
        <CardTitle>Active sessions</CardTitle>
        <CardDescription>
          {isSelf
            ? "Where you're signed in. Sign your own browser out from the account menu."
            : "Browsers signed in to this account right now."}
        </CardDescription>
        {others.length > 0 ? (
          <CardAction>
            <Button variant="destructive" disabled={revokeAll.isPending} onClick={signOutAll}>
              {revokeAll.isPending ? <Spinner data-icon="inline-start" /> : <LogOutIcon data-icon="inline-start" />}
              {isSelf ? "Sign out other browsers" : "Sign out everywhere"}
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>
        {sessions.isPending ? (
          <SessionListSkeleton />
        ) : sessions.isError ? (
          <SectionError
            title="Sessions couldn't be loaded"
            error={sessions.error}
            onRetry={() => void sessions.refetch()}
          />
        ) : sessions.data.length === 0 ? (
          <Empty className="border border-dashed">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MonitorOffIcon />
              </EmptyMedia>
              <EmptyTitle>Not signed in anywhere</EmptyTitle>
              <EmptyDescription>
                {user.disabledAt ? "The account is disabled, so it can't sign in." : "Sessions appear here when they sign in."}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ItemGroup>
            {sessions.data.map((session) => (
              <SessionItem
                key={session.id}
                session={session}
                // Your own current browser is signed out from the account menu, not here.
                hideSignOut={session.current}
                pending={revoke.isPending && revoke.variables === session.id}
                onSignOut={(s) =>
                  revoke.mutate(s.id, {
                    onSuccess: () =>
                      toast.add({
                        title: "Session ended",
                        description: `${describeUserAgent(s.userAgent) ?? "That browser"} must sign in again.`,
                        type: "success",
                      }),
                    onError: (error) =>
                      toast.add({ title: "Couldn't end the session", description: describeAdminError(error), type: "error" }),
                  })
                }
              />
            ))}
          </ItemGroup>
        )}
      </CardContent>
    </Card>
  )
}

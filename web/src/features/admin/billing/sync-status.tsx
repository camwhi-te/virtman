import { RefreshCwIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { Facts } from "@/features/vms/vm-overview"
import { formatDateTime, timeAgo } from "@/lib/format"
import { describeAdminError } from "../describe-error"
import { useSyncNow, useSyncStatus } from "./records-api"

const ago = (iso: string | null) =>
  iso ? (
    <time dateTime={iso} title={formatDateTime(iso)}>
      {timeAgo(iso)}
    </time>
  ) : (
    "Never"
  )

/** How up to date the Stripe mirror is, the billing settings, and "Sync now". */
export function SyncStatusCard() {
  const status = useSyncStatus()
  const sync = useSyncNow()
  const s = status.data
  return (
    <Card>
      <CardHeader>
        <CardTitle>Sync with Stripe</CardTitle>
        <CardDescription>virtman reads Stripe's events on a timer, and everything again now and then.</CardDescription>
        <CardAction>
          <Button
            variant="outline"
            disabled={sync.isPending || s?.configured === false}
            onClick={() =>
              sync.mutate(undefined, {
                onSuccess: ({ counts }) =>
                  toast.add({
                    title: "Synced with Stripe",
                    description: Object.entries(counts)
                      .map(([k, n]) => `${n} ${k}`)
                      .join(", "),
                    type: "success",
                  }),
                onError: (error) => toast.add({ title: "Sync failed", description: describeAdminError(error, "sync"), type: "error" }),
              })
            }
          >
            {sync.isPending ? <Spinner data-icon="inline-start" /> : <RefreshCwIcon data-icon="inline-start" />}
            Sync now
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!s ? (
          <Skeleton className="h-32" />
        ) : (
          <>
            {s.ok === false ? (
              <Alert variant="destructive">
                <AlertTitle>The last sync failed</AlertTitle>
                <AlertDescription>{s.error}</AlertDescription>
              </Alert>
            ) : null}
            <Facts
              rows={[
                ["Events read", ago(s.eventsSyncedAt)],
                ["Everything re-read", ago(s.reconciledAt)],
                ["Polls every", s.intervalSeconds ? `${s.intervalSeconds} s` : "Off (BILLING_SYNC_INTERVAL_SECONDS=0)"],
                ["Full re-read every", `${s.reconcileMinutes} min`],
                ["Currency", s.currency.toUpperCase()],
                ["Unpaid machines deleted after", `${s.terminateAfterDays} days suspended`],
              ]}
            />
          </>
        )}
      </CardContent>
    </Card>
  )
}

import { RefreshCwIcon, TriangleAlertIcon } from "lucide-react"
import { useEffect, useRef } from "react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { formatDateTime, timeAgo } from "@/lib/format"
import { describeAdminError } from "../describe-error"
import { useSyncVms, useVmSyncStatus, type SyncResult } from "./api"

/** "2 added, 1 changed" or "no changes". */
function describeResult(results: SyncResult[]): string {
  const sum = (key: "added" | "removed" | "changed") =>
    results.reduce((n, r) => n + r[key], 0)
  const parts = [
    sum("added") ? `${sum("added")} added` : null,
    sum("removed") ? `${sum("removed")} gone` : null,
    sum("changed") ? `${sum("changed")} changed` : null,
  ].filter(Boolean)
  return parts.length ? parts.join(", ") : "no changes"
}

/**
 * When the VMs were last read from Proxmox, how often the background worker
 * does it, and a "Sync now" button. With `hostId`, just that host; it syncs
 * once by itself if the host never was.
 */
export function SyncNow({ hostId }: { hostId?: string }) {
  const status = useVmSyncStatus(hostId)
  const sync = useSyncVms()
  const hosts = (status.data?.hosts ?? []).filter((h) => h.enabled)
  const synced = hosts.filter((h) => h.syncedAt)
  // The oldest sync is the one that says how fresh the whole list is.
  const oldest = synced.length
    ? synced.reduce((a, b) => (a.syncedAt! < b.syncedAt! ? a : b))
    : null
  const failing = hosts.filter((h) => h.ok === false)
  const interval = status.data?.intervalMinutes

  const run = () =>
    sync.mutate(hostId, {
      onSuccess: ({ results }) => {
        const failed = results.filter((r) => !r.ok)
        if (failed.length) {
          toast.add({
            title: failed.length === results.length ? "Sync failed" : "Some hosts didn't sync",
            description: failed.map((r) => `${r.hostName}: ${r.error}`).join(" "),
            type: "error",
          })
        } else {
          toast.add({
            title: "VMs synced",
            description: `${results.length === 1 ? results[0].hostName : `${results.length} hosts`}: ${describeResult(results)}.`,
            type: "success",
          })
        }
      },
      onError: (error) =>
        toast.add({
          title: "Couldn't sync",
          description: describeAdminError(error, "host"),
          type: "error",
        }),
    })

  // A host that was never synced is synced once when its VMs are first shown.
  const autoSynced = useRef(false)
  const neverSynced = !!hostId && status.isSuccess && hosts.length === 1 && !hosts[0].syncedAt
  useEffect(() => {
    if (neverSynced && !autoSynced.current) {
      autoSynced.current = true
      sync.mutate(hostId)
    }
  }, [neverSynced, hostId, sync])

  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="flex flex-col text-right text-xs text-muted-foreground">
        {failing.length ? (
          <span
            className="inline-flex items-center justify-end gap-1 text-destructive"
            title={failing.map((h) => `${h.hostName}: ${h.error}`).join("\n")}
          >
            <TriangleAlertIcon className="size-3.5" aria-hidden="true" />
            {hostId
              ? `Last sync failed: ${failing[0].error}`
              : `Last sync failed on ${failing.map((h) => h.hostName).join(", ")}`}
          </span>
        ) : null}
        <span>
          {oldest ? (
            <>
              Synced{" "}
              <time dateTime={oldest.syncedAt!} title={formatDateTime(oldest.syncedAt!)}>
                {timeAgo(oldest.syncedAt!)}
              </time>
            </>
          ) : status.isSuccess ? (
            "Never synced"
          ) : null}
          {interval === undefined
            ? null
            : interval
              ? ` · automatically every ${interval} min`
              : " · automatic sync is off"}
        </span>
      </p>
      <Button
        variant="outline"
        onClick={run}
        disabled={sync.isPending}
        aria-busy={sync.isPending || undefined}
      >
        {sync.isPending ? (
          <Spinner data-icon="inline-start" />
        ) : (
          <RefreshCwIcon data-icon="inline-start" />
        )}
        Sync now
      </Button>
    </div>
  )
}

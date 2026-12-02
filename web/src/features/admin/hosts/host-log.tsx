import type { Column } from "@/components/data-table/data-table"
import { listQuery } from "@/lib/list-params"
import {
  ChangeLines,
  LogView,
  actorColumn,
  eventColumn,
  ipColumn,
  useLogParams,
  whenColumn,
  type EventInfo,
  type LogSort,
} from "../log-view"
import { describeChanges } from "../users/log-events"
import { useHostAuditLog, type HostLogEntry } from "./api"

export const HOST_EVENTS: Record<string, EventInfo> = {
  created: { label: "Added", tone: "good" },
  updated: { label: "Updated", tone: "neutral" },
  "secret-rotated": { label: "Secret replaced", tone: "warn" },
  "connection-tested": { label: "Connection tested", tone: "neutral" },
  "ip-updated": { label: "Address noted", tone: "neutral" },
  deleted: { label: "Removed", tone: "bad" },
}

const FIELD_LABELS: Record<string, string> = {
  name: "Name",
  url: "Address",
  tokenId: "Token ID",
  fingerprint: "Pinned certificate",
  enabled: "Enabled",
  notes: "Notes",
  tags: "Tags",
  nodeName: "Node",
  address: "Address",
  reserved: "Reserved",
  note: "Note",
}

/** One line for a connection check: "Connected: PVE 9.0.3 on pve" or "Failed: …". */
export function describeCheck(check: Record<string, unknown>): string {
  if (check.ok) {
    const node = check.node ? ` on ${String(check.node as string)}` : ""
    return `Connected: PVE ${String(check.version as string)}${node}`
  }
  return `Failed: ${String(check.message as string)}`
}

function describeEntry(entry: HostLogEntry): string[] {
  const details = entry.details
  if (!details) return []
  if (entry.event === "connection-tested") return [describeCheck(details)]
  const { check, ...rest } = details
  const lines = describeChanges(rest, FIELD_LABELS)
  if (check && typeof check === "object")
    lines.push(describeCheck(check as Record<string, unknown>))
  return lines
}

/** log_hosts for one host: who added, changed, tested or removed it, and what changed. */
export function HostLog({ hostId }: { hostId: string }) {
  const list = useLogParams("hl.")
  const query = useHostAuditLog(hostId, listQuery(list.params))
  const columns: Column<HostLogEntry, LogSort>[] = [
    whenColumn(),
    eventColumn(HOST_EVENTS),
    {
      id: "changes",
      header: "Details",
      className: "whitespace-normal min-w-56 break-words",
      cell: (entry) => <ChangeLines lines={describeEntry(entry)} />,
    },
    actorColumn(),
    ipColumn(),
  ]
  return (
    <LogView
      label="Host history"
      noun="events"
      list={list}
      query={query}
      columns={columns}
      events={HOST_EVENTS}
      searchPlaceholder="Search admin email or IP…"
    />
  )
}

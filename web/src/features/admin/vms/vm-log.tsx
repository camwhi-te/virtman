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
import { describeNic, formatMib } from "@/features/vms/vm-badges"
import { useVmAuditLog, type VmLogEntry, type VmNic } from "./api"

export const VM_EVENTS: Record<string, EventInfo> = {
  created: { label: "Created", tone: "good" },
  updated: { label: "Updated", tone: "neutral" },
  started: { label: "Started", tone: "good" },
  shutdown: { label: "Shut down", tone: "neutral" },
  stopped: { label: "Stopped", tone: "warn" },
  rebooted: { label: "Rebooted", tone: "neutral" },
  assigned: { label: "Owner changed", tone: "neutral" },
  deleted: { label: "Deleted", tone: "bad" },
  discovered: { label: "Found by sync", tone: "neutral" },
  "changed-externally": { label: "Changed outside virtman", tone: "warn" },
  vanished: { label: "Gone from host", tone: "bad" },
}

const FIELD_LABELS: Record<string, string> = {
  name: "Name",
  status: "Status",
  template: "Template",
  cores: "Cores",
  sockets: "Sockets",
  memoryMib: "Memory",
  bootDisk: "Boot disk",
  storage: "Storage",
  diskMib: "Disk",
  kvm: "KVM",
  ostype: "Guest OS",
  onboot: "Start on boot",
  agent: "Guest agent",
  iso: "CD/DVD",
  cloudInit: "Cloud-init drive",
  nics: "Network",
  description: "Notes",
  bridges: "Bridges",
  pending: "Applies after restart",
  error: "Error",
  alreadyGone: "Already gone from the node",
  owner: "Owner",
  reason: "Why",
}

const MIB_FIELDS = new Set(["memoryMib", "diskMib"])

/** Makes sizes and NICs readable before the generic change lines. */
function readable(details: Record<string, unknown>): Record<string, unknown> {
  const show = (field: string, value: unknown): unknown => {
    if (MIB_FIELDS.has(field) && typeof value === "number") return formatMib(value)
    if (field === "nics" && Array.isArray(value)) return (value as VmNic[]).map((n) => `${n.id}: ${describeNic(n)}`)
    return value
  }
  const shown = { ...details }
  delete shown.ownerId // the email says who; the id is for queries
  if (shown.owner && typeof shown.owner === "object") {
    const { from, to } = shown.owner as { from: unknown; to: unknown }
    shown.owner = { from: from ?? "nobody", to: to ?? "nobody" }
  }
  if (shown.reason === "owner-deleted") shown.reason = "The owner's account was deleted"
  return Object.fromEntries(
    Object.entries(shown).map(([field, value]) => {
      if (value && typeof value === "object" && "to" in value) {
        const { from, to } = value as { from: unknown; to: unknown }
        return [field, { from: show(field, from), to: show(field, to) }]
      }
      return [field, show(field, value)]
    })
  )
}

function describeEntry(entry: VmLogEntry): string[] {
  const details = entry.details
  if (!details) return []
  // Power actions: whether it worked, and the state after.
  if ("ok" in details) {
    if (!details.ok) return [String(details.error as string)]
    if (details.done === false) return ["Still in progress when virtman stopped waiting"]
    return details.status ? [`Now ${String(details.status as string)}`] : []
  }
  return describeChanges(readable(details), FIELD_LABELS)
}

/** log_vms for one VM: what virtman did to it, and what syncs found changed. */
export function VmLog({ vmId }: { vmId: string }) {
  const list = useLogParams("vl.")
  const query = useVmAuditLog(vmId, listQuery(list.params))
  const columns: Column<VmLogEntry, LogSort>[] = [
    whenColumn(),
    eventColumn(VM_EVENTS),
    {
      id: "changes",
      header: "Details",
      className: "whitespace-normal min-w-56 break-words",
      cell: (entry) => <ChangeLines lines={describeEntry(entry)} />,
    },
    {
      ...actorColumn(),
      cell: (entry) =>
        entry.actorEmail ? (
          <span>
            {entry.actorEmail}
            {entry.via === "sync" ? <span className="text-muted-foreground"> (sync)</span> : null}
            {entry.via === "client" ? <span className="text-muted-foreground"> (owner, client area)</span> : null}
          </span>
        ) : (
          <span className="text-muted-foreground">
            {entry.via === "sync" ? "Background sync" : entry.via === "cli" ? "CLI" : "—"}
          </span>
        ),
    },
    ipColumn(),
  ]
  return (
    <LogView
      label="VM history"
      noun="events"
      list={list}
      query={query}
      columns={columns}
      events={VM_EVENTS}
      searchPlaceholder="Search email or IP…"
    />
  )
}

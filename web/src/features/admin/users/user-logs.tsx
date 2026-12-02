import type { Column } from "@/components/data-table/data-table"
import { describeUserAgent } from "@/lib/format"
import { listQuery } from "@/lib/list-params"
import {
  ChangeLines,
  LogView,
  actorColumn,
  eventColumn,
  ipColumn,
  useLogParams,
  whenColumn,
  type LogSort,
} from "../log-view"
import { useUserAuditLog, useUserSessionLog, type AuditLogEntry, type SessionLogEntry } from "./api"
import { AUDIT_EVENTS, SESSION_EVENTS, describeChanges, describeReason } from "./log-events"

/** log_sessions for one user: sign-ins (and failures), sign-outs, ended sessions. */
export function SessionLog({ userId }: { userId: string }) {
  const list = useLogParams("sl.")
  const query = useUserSessionLog(userId, listQuery(list.params))
  const columns: Column<SessionLogEntry, LogSort>[] = [
    whenColumn(),
    eventColumn(SESSION_EVENTS),
    {
      id: "details",
      header: "Details",
      className: "whitespace-normal min-w-48",
      cell: (entry) => {
        const parts = [
          entry.reason ? describeReason(entry.reason) : null,
          entry.method && entry.event !== "sign-in-failed" ? `via ${entry.method}` : null,
          entry.details?.by ? "by an admin" : entry.details?.via === "cli" ? "from the CLI" : null,
          entry.details?.keptCurrent ? "kept the admin's own browser" : null,
        ].filter(Boolean)
        return parts.length ? parts.join(" · ") : <span className="text-muted-foreground">—</span>
      },
    },
    ipColumn(),
    {
      id: "device",
      header: "Device",
      className: "text-muted-foreground",
      cell: (entry) => (
        <span title={entry.userAgent ?? undefined}>{describeUserAgent(entry.userAgent) ?? "—"}</span>
      ),
    },
  ]
  return (
    <LogView
      label="Sign-in history"
      noun="events"
      list={list}
      query={query}
      columns={columns}
      events={SESSION_EVENTS}
      searchPlaceholder="Search IP or browser…"
    />
  )
}

/** log_users for one user: who changed the account, and what. */
export function AuditLog({ userId }: { userId: string }) {
  const list = useLogParams("al.")
  const query = useUserAuditLog(userId, listQuery(list.params))
  const columns: Column<AuditLogEntry, LogSort>[] = [
    whenColumn(),
    eventColumn(AUDIT_EVENTS),
    {
      id: "changes",
      header: "Changes",
      className: "whitespace-normal min-w-48",
      cell: (entry) => (
        <ChangeLines lines={describeChanges(entry.event === "session-revoked" ? null : entry.details)} />
      ),
    },
    actorColumn(),
    ipColumn(),
  ]
  return (
    <LogView
      label="Account changes"
      noun="changes"
      list={list}
      query={query}
      columns={columns}
      events={AUDIT_EVENTS}
      searchPlaceholder="Search admin email or IP…"
    />
  )
}

import { ScrollTextIcon, SearchXIcon } from "lucide-react"
import type { UseQueryResult } from "@tanstack/react-query"

import { DataTable, type Column } from "@/components/data-table/data-table"
import { TablePagination } from "@/components/data-table/table-pagination"
import { TableFilter, TableSearch, TableToolbar } from "@/components/data-table/table-toolbar"
import { SectionError } from "@/components/feedback/section-error"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { describeUserAgent, formatDateTime, timeAgo } from "@/lib/format"
import { listQuery, useListParams, type Page } from "@/lib/list-params"
import { cn } from "@/lib/utils"
import {
  LOG_FILTERS,
  LOG_SORTS,
  useUserAuditLog,
  useUserSessionLog,
  type AuditLogEntry,
  type LogSort,
  type SessionLogEntry,
} from "./api"
import {
  AUDIT_EVENTS,
  SESSION_EVENTS,
  describeChanges,
  describeReason,
  eventInfo,
  eventOptions,
  type EventInfo,
} from "./log-events"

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
      cell: (entry) => {
        const lines = describeChanges(
          entry.event === "session-revoked" ? null : entry.details
        )
        return lines.length ? (
          <ul className="flex flex-col gap-0.5">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : (
          <span className="text-muted-foreground">—</span>
        )
      },
    },
    {
      id: "by",
      header: "By",
      cell: (entry) =>
        entry.actorEmail ? (
          <span>{entry.actorEmail}</span>
        ) : (
          <span className="text-muted-foreground">
            {entry.via === "cli" ? "CLI" : entry.via === "register" ? "Self-registration" : "—"}
          </span>
        ),
    },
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

function useLogParams(prefix: string) {
  return useListParams({
    sorts: LOG_SORTS,
    defaultSort: "createdAt",
    defaultOrder: "desc",
    filters: LOG_FILTERS,
    prefix,
  })
}

function LogView<T extends { id: string }>({
  label,
  noun,
  list,
  query,
  columns,
  events,
  searchPlaceholder,
}: {
  label: string
  noun: string
  list: ReturnType<typeof useLogParams>
  query: UseQueryResult<Page<T>>
  columns: Column<T, LogSort>[]
  events: Record<string, EventInfo>
  searchPlaceholder: string
}) {
  const { params } = list
  return (
    <div className="flex flex-col gap-4">
      <TableToolbar>
        <TableSearch
          label={`Search ${label.toLowerCase()}`}
          placeholder={searchPlaceholder}
          value={params.search}
          onSearch={list.setSearch}
        />
        <TableFilter
          label="Filter by event"
          allLabel="All events"
          value={params.filters.event}
          options={eventOptions(events)}
          onChange={(v) => list.setFilter("event", v)}
        />
        {list.narrowed ? (
          <Button variant="ghost" onClick={list.clear}>
            Clear filters
          </Button>
        ) : null}
      </TableToolbar>
      {query.isError && !query.data ? (
        <SectionError title={`${label} couldn't be loaded`} error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <>
          <DataTable
            label={label}
            columns={columns}
            rows={query.data?.items}
            rowKey={(row) => row.id}
            sort={params.sort}
            order={params.order}
            onSort={list.toggleSort}
            loading={query.isPending}
            fetching={query.isFetching}
            empty={
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">{list.narrowed ? <SearchXIcon /> : <ScrollTextIcon />}</EmptyMedia>
                  <EmptyTitle>{list.narrowed ? `No ${noun} match` : `No ${noun} yet`}</EmptyTitle>
                </EmptyHeader>
                {list.narrowed ? (
                  <EmptyContent>
                    <Button variant="outline" onClick={list.clear}>
                      Clear filters
                    </Button>
                  </EmptyContent>
                ) : null}
              </Empty>
            }
          />
          {query.data ? (
            <TablePagination
              noun={noun}
              page={query.data.page}
              pageSize={query.data.pageSize}
              total={query.data.total}
              totalPages={query.data.totalPages}
              onPageChange={list.setPage}
              onPageSizeChange={list.setPageSize}
            />
          ) : null}
        </>
      )}
    </div>
  )
}

function whenColumn<T extends { createdAt: string }>(): Column<T, LogSort> {
  return {
    id: "createdAt",
    header: "When",
    sortKey: "createdAt",
    cell: (entry) => (
      <time dateTime={entry.createdAt} title={timeAgo(entry.createdAt)} className="tabular-nums">
        {formatDateTime(entry.createdAt)}
      </time>
    ),
  }
}

const TONES: Record<EventInfo["tone"], string> = {
  neutral: "bg-offline",
  good: "bg-online",
  warn: "bg-signal",
  bad: "bg-destructive",
}

function eventColumn<T extends { event: string }>(events: Record<string, EventInfo>): Column<T, LogSort> {
  return {
    id: "event",
    header: "Event",
    sortKey: "event",
    cell: (entry) => {
      const info = eventInfo(events, entry.event)
      return (
        <Badge variant="outline" className="gap-1.5">
          <span aria-hidden="true" className={cn("size-1.5 rounded-full", TONES[info.tone])} />
          {info.label}
        </Badge>
      )
    },
  }
}

function ipColumn<T extends { ip: string | null }>(): Column<T, LogSort> {
  return {
    id: "ip",
    header: "IP",
    cell: (entry) =>
      entry.ip ? (
        <span translate="no" className="font-mono text-xs">
          {entry.ip}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  }
}

import { ScrollTextIcon, SearchXIcon } from "lucide-react"
import type { UseQueryResult } from "@tanstack/react-query"

import { DataTable, type Column } from "@/components/data-table/data-table"
import { TablePagination } from "@/components/data-table/table-pagination"
import { TableFilter, TableSearch, TableToolbar } from "@/components/data-table/table-toolbar"
import { SectionError } from "@/components/feedback/section-error"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { formatDateTime, timeAgo } from "@/lib/format"
import { useListParams, type Page } from "@/lib/list-params"
import { cn } from "@/lib/utils"

/** The query every log_* view takes (src/common/log-list-query.ts). */
export const LOG_SORTS = ["createdAt", "event"] as const
export type LogSort = (typeof LOG_SORTS)[number]
export const LOG_FILTERS = ["event"] as const

/** How a log_* event reads in the UI, and whether it's worth noticing. */
export interface EventInfo {
  label: string
  tone: "neutral" | "good" | "warn" | "bad"
}

export function eventInfo(events: Record<string, EventInfo>, event: string): EventInfo {
  return events[event] ?? { label: event, tone: "neutral" }
}

export const eventOptions = (events: Record<string, EventInfo>) =>
  Object.entries(events).map(([value, { label }]) => ({ value, label }))

/** A log's page, sort and filters in the URL, under its own prefix ("al." → ?al.page=2). */
export function useLogParams(prefix: string) {
  return useListParams({
    sorts: LOG_SORTS,
    defaultSort: "createdAt",
    defaultOrder: "desc",
    filters: LOG_FILTERS,
    prefix,
  })
}

/** A log_* table: search, an event filter, sortable columns and pages. */
export function LogView<T extends { id: string }>({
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

export function whenColumn<T extends { createdAt: string }>(): Column<T, LogSort> {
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

export function eventColumn<T extends { event: string }>(events: Record<string, EventInfo>): Column<T, LogSort> {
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

export function ipColumn<T extends { ip: string | null }>(): Column<T, LogSort> {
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

/** Who did it: the admin's email, or where it came from. */
export function actorColumn<T extends { actorEmail: string | null; via: string }>(): Column<T, LogSort> {
  return {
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
  }
}

/** A list of change lines, or a dash. */
export function ChangeLines({ lines }: { lines: string[] }) {
  return lines.length ? (
    <ul className="flex flex-col gap-0.5">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  ) : (
    <span className="text-muted-foreground">—</span>
  )
}

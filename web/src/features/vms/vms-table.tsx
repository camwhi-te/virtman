import { MonitorIcon, SearchXIcon } from "lucide-react"
import { useMemo, type ReactNode } from "react"
import { Link } from "react-router"

import { DataTable, type Column } from "@/components/data-table/data-table"
import { TablePagination } from "@/components/data-table/table-pagination"
import {
  TableFilter,
  TableSearch,
  TableToolbar,
} from "@/components/data-table/table-toolbar"
import { SectionError } from "@/components/feedback/section-error"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { listQuery, useListParams } from "@/lib/list-params"
import { useVms } from "./api"
import type { VmScope } from "./scope"
import { VM_BASE_SORTS, type Vm } from "./types"
import {
  VmStatusBadge,
  describeNic,
  formatCpu,
  formatMib,
  formatUptime,
} from "./vm-badges"

const STATUS_OPTIONS = [
  { value: "running", label: "Running" },
  { value: "stopped", label: "Stopped" },
  { value: "other", label: "Other" },
]

/** A filter dropdown an area adds to the toolbar; `name` is its query parameter. */
export interface VmTableFilter {
  name: string
  label: string
  allLabel: string
  options: { value: string; label: string }[]
}

/**
 * VMs, searchable, filterable, sorted and paged on the server: the one VM
 * table for both areas. It shows what every VM has (name, VMID, status,
 * hardware, network, uptime) and links each to its page in `scope`. An area
 * adds its own columns (after VMID), filters and fixed query parameters: the
 * admin area's host and owner, for example.
 */
export function VmsTable<T extends Vm>({
  scope,
  columns: extraColumns = [],
  filters = [],
  query: fixed = {},
  prefix = "",
  searchPlaceholder = "Search name or VMID…",
  actions,
  empty,
}: {
  scope: VmScope
  /** Area-specific columns, shown after the VMID. A `sortKey` must be one the API sorts by. */
  columns?: Column<T, string>[]
  filters?: VmTableFilter[]
  /** Always sent, e.g. `{ hostId }` on a host's page. */
  query?: Record<string, string>
  /** Keeps the table's URL parameters apart from the page's (tabs). */
  prefix?: string
  searchPlaceholder?: string
  /** Toolbar buttons on the right (sync, new VM). */
  actions?: ReactNode
  /** What to show when there are no VMs at all. */
  empty?: ReactNode
}) {
  const sorts = useMemo(
    () => [...VM_BASE_SORTS, ...extraColumns.flatMap((c) => (c.sortKey ? [c.sortKey] : []))],
    [extraColumns]
  )
  const filterNames = useMemo(() => ["status", ...filters.map((f) => f.name)], [filters])
  const list = useListParams<string, string>({
    sorts,
    defaultSort: "name",
    defaultOrder: "asc",
    filters: filterNames,
    prefix,
  })
  const { params } = list
  const query = useVms<T>(scope, { ...listQuery(params), ...fixed })

  const columns: Column<T, string>[] = [
    {
      id: "name",
      header: "Name",
      sortKey: "name",
      cell: (vm) => (
        <span className="flex items-center gap-2">
          <Link
            to={scope.vmPath(vm.id)}
            className="font-medium underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            {vm.name}
          </Link>
          {vm.template ? <Badge variant="secondary">Template</Badge> : null}
        </span>
      ),
    },
    {
      id: "vmid",
      header: "VMID",
      sortKey: "vmid",
      className: "font-mono text-xs tabular-nums",
      cell: (vm) => vm.vmid,
    },
    ...extraColumns,
    {
      id: "status",
      header: "Status",
      sortKey: "status",
      cell: (vm) => <VmStatusBadge status={vm.status} />,
    },
    {
      id: "cpu",
      header: "CPU",
      className: "tabular-nums",
      cell: (vm) => (
        <span className="flex flex-col">
          {formatCpu(vm)}
          {vm.status === "running" ? (
            <span className="text-xs text-muted-foreground">
              {Math.round(vm.cpuUsage * 100)}% used
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: "memory",
      header: "Memory",
      sortKey: "memoryMib",
      className: "tabular-nums",
      cell: (vm) => (
        <span className="flex flex-col">
          {formatMib(vm.memoryMib)}
          {vm.status === "running" ? (
            <span className="text-xs text-muted-foreground">
              {formatMib(vm.memoryUsedMib)} used
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: "disk",
      header: "Disk",
      className: "tabular-nums",
      cell: (vm) =>
        vm.diskMib ? (
          <span className="flex flex-col">
            {formatMib(vm.diskMib)}
            {vm.storage ? (
              <span translate="no" className="font-mono text-xs text-muted-foreground">
                {vm.storage}
              </span>
            ) : null}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      id: "network",
      header: "Network",
      className: "font-mono text-xs",
      cell: (vm) =>
        vm.nics.length ? (
          <ul translate="no" className="flex flex-col gap-0.5">
            {vm.nics.map((nic) => (
              <li key={nic.id}>{describeNic(nic)}</li>
            ))}
          </ul>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      id: "uptime",
      header: "Uptime",
      className: "tabular-nums text-muted-foreground",
      cell: (vm) => formatUptime(vm.uptime),
    },
  ]

  const noun = scope.noun.toLowerCase()
  return (
    <div className="flex flex-col gap-4">
      <TableToolbar actions={actions}>
        <TableSearch
          label={`Search ${noun}`}
          placeholder={searchPlaceholder}
          value={params.search}
          onSearch={list.setSearch}
        />
        {filters.map((f) => (
          <TableFilter
            key={f.name}
            label={f.label}
            allLabel={f.allLabel}
            value={params.filters[f.name]}
            options={f.options}
            onChange={(v) => list.setFilter(f.name, v)}
          />
        ))}
        <TableFilter
          label="Filter by status"
          allLabel="Any status"
          value={params.filters.status}
          options={STATUS_OPTIONS}
          onChange={(v) => list.setFilter("status", v)}
        />
        {list.narrowed ? (
          <Button variant="ghost" onClick={list.clear}>
            Clear filters
          </Button>
        ) : null}
      </TableToolbar>

      {query.isError && !query.data ? (
        <SectionError
          title={`${scope.noun} couldn't be loaded`}
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <>
          <DataTable
            label={scope.noun}
            columns={columns}
            rows={query.data?.items}
            rowKey={(vm) => vm.id}
            sort={params.sort}
            order={params.order}
            onSort={list.toggleSort}
            loading={query.isPending}
            fetching={query.isFetching}
            empty={
              list.narrowed ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <SearchXIcon />
                    </EmptyMedia>
                    <EmptyTitle>{`No ${noun} match`}</EmptyTitle>
                    <EmptyDescription>
                      Try another search, or clear the filters.
                    </EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button variant="outline" onClick={list.clear}>
                      Clear filters
                    </Button>
                  </EmptyContent>
                </Empty>
              ) : params.page > 1 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>{`No ${noun} on this page`}</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              ) : (
                (empty ?? (
                  <Empty>
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <MonitorIcon />
                      </EmptyMedia>
                      <EmptyTitle>{`No ${noun}`}</EmptyTitle>
                    </EmptyHeader>
                  </Empty>
                ))
              )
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

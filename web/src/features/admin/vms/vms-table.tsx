import { MonitorIcon, SearchXIcon } from "lucide-react"
import type { ReactNode } from "react"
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
import { useAdminHosts } from "../hosts/api"
import { VM_FILTERS, VM_SORTS, useAdminVms, type Vm, type VmSort } from "./api"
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

/**
 * VMs from virtman's mirror: searchable, filterable, sorted and paged on the
 * server. With `hostId` it shows one host's VMs (no host column or filter):
 * the host page's VMs tab. Without, every host's: the admin VMs page.
 */
export function VmsTable({
  hostId,
  actions,
  empty,
}: {
  hostId?: string
  /** Toolbar buttons on the right (sync, new VM). */
  actions?: ReactNode
  /** What to show when there are no VMs at all. */
  empty?: ReactNode
}) {
  const list = useListParams({
    sorts: VM_SORTS,
    defaultSort: "name",
    defaultOrder: "asc",
    filters: VM_FILTERS,
    // On the host page the table shares the URL with the page's tabs.
    prefix: hostId ? "vm." : "",
  })
  const { params } = list
  const query = useAdminVms({
    ...listQuery(params),
    ...(hostId ? { hostId } : {}),
  })
  const hosts = useAdminHosts({ pageSize: 100, sort: "name", order: "asc" })
  const hostOptions = (hosts.data?.items ?? []).map((h) => ({
    value: h.id,
    label: h.name,
  }))

  const columns: Column<Vm, VmSort>[] = [
    {
      id: "name",
      header: "Name",
      sortKey: "name",
      cell: (vm) => (
        <span className="flex items-center gap-2">
          <Link
            to={`/admin/vms/${vm.id}`}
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
    ...(hostId
      ? []
      : [
          {
            id: "host",
            header: "Host",
            sortKey: "host",
            cell: (vm) => (
              <Link
                to={`/admin/hosts/${vm.hostId}?tab=vms`}
                className="underline-offset-4 hover:underline"
              >
                {vm.hostName}
              </Link>
            ),
          } satisfies Column<Vm, VmSort>,
        ]),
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

  return (
    <div className="flex flex-col gap-4">
      <TableToolbar actions={actions}>
        <TableSearch
          label="Search VMs by name or VMID"
          placeholder="Search name or VMID…"
          value={params.search}
          onSearch={list.setSearch}
        />
        {hostId ? null : (
          <TableFilter
            label="Filter by host"
            allLabel="All hosts"
            value={params.filters.hostId}
            options={hostOptions}
            onChange={(v) => list.setFilter("hostId", v)}
          />
        )}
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
          title="VMs couldn't be loaded"
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <>
          <DataTable
            label="VMs"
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
                    <EmptyTitle>No VMs match</EmptyTitle>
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
                    <EmptyTitle>No VMs on this page</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              ) : (
                (empty ?? (
                  <Empty>
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <MonitorIcon />
                      </EmptyMedia>
                      <EmptyTitle>No VMs</EmptyTitle>
                      <EmptyDescription>
                        {hostId
                          ? "This host has no QEMU VMs, or it hasn't been synced yet."
                          : "No host has QEMU VMs, or they haven't been synced yet."}
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ))
              )
            }
          />
          {query.data ? (
            <TablePagination
              noun="VMs"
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

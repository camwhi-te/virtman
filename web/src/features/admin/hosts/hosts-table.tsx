import { PlusIcon, SearchXIcon, ServerIcon } from "lucide-react"
import { Link } from "react-router"

import { DataTable, type Column } from "@/components/data-table/data-table"
import { TablePagination } from "@/components/data-table/table-pagination"
import {
  TableFilter,
  TableSearch,
  TableToolbar,
} from "@/components/data-table/table-toolbar"
import { SectionError } from "@/components/feedback/section-error"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { formatDateTime, timeAgo } from "@/lib/format"
import { listQuery, useListParams } from "@/lib/list-params"
import {
  HOST_FILTERS,
  HOST_SORTS,
  useAdminHosts,
  useHostTags,
  type Host,
  type HostSort,
} from "./api"
import { EnabledBadge, HealthBadge, TagList } from "./host-badges"

const STATUS_OPTIONS = [
  { value: "enabled", label: "Enabled" },
  { value: "disabled", label: "Disabled" },
]
const HEALTH_OPTIONS = [
  { value: "ok", label: "Connected" },
  { value: "failing", label: "Failing" },
  { value: "unchecked", label: "Not checked" },
]

/** Every Proxmox host: searchable, filterable by tag/status/health, sortable and paged on the server. */
export function HostsTable() {
  const list = useListParams({
    sorts: HOST_SORTS,
    defaultSort: "name",
    defaultOrder: "asc",
    filters: HOST_FILTERS,
  })
  const { params } = list
  const query = useAdminHosts(listQuery(params))
  const tags = useHostTags()
  const tagOptions = (tags.data ?? []).map((t) => ({
    value: t.tag,
    label: `${t.tag} (${t.hosts})`,
  }))
  // A tag from a link that no host has any more still shows as selected.
  if (
    params.filters.tag &&
    !tagOptions.some((o) => o.value === params.filters.tag)
  ) {
    tagOptions.push({ value: params.filters.tag, label: params.filters.tag })
  }

  const columns: Column<Host, HostSort>[] = [
    {
      id: "name",
      header: "Name",
      sortKey: "name",
      cell: (host) => (
        <Link
          to={`/admin/hosts/${host.id}`}
          className="font-medium underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          {host.name}
        </Link>
      ),
    },
    {
      id: "url",
      header: "API address",
      sortKey: "url",
      className: "font-mono text-xs",
      cell: (host) => (
        <span translate="no">{host.url.replace(/^https:\/\//, "")}</span>
      ),
    },
    {
      id: "node",
      header: "Node",
      cell: (host) =>
        host.nodeName ? (
          <span className="flex flex-col">
            <span translate="no">{host.nodeName}</span>
            {host.clusterName ? (
              <span className="text-xs text-muted-foreground">
                cluster {host.clusterName}
              </span>
            ) : null}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      id: "version",
      header: "Version",
      className: "tabular-nums text-muted-foreground",
      cell: (host) => (host.pveVersion ? `PVE ${host.pveVersion}` : "—"),
    },
    {
      id: "health",
      header: "Connection",
      sortKey: "lastCheckAt",
      cell: (host) => (
        <span className="flex flex-col items-start gap-0.5">
          <HealthBadge host={host} />
          {host.lastCheckAt ? (
            <time
              dateTime={host.lastCheckAt}
              title={formatDateTime(host.lastCheckAt)}
              className="text-xs text-muted-foreground"
            >
              {timeAgo(host.lastCheckAt)}
            </time>
          ) : null}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (host) => <EnabledBadge enabled={host.enabled} />,
    },
    {
      id: "tags",
      header: "Tags",
      className: "whitespace-normal",
      cell: (host) => <TagList tags={host.tags} />,
    },
  ]

  return (
    <div className="flex flex-col gap-4">
      <TableToolbar
        actions={
          <Button render={<Link to="/admin/hosts/new" />}>
            <PlusIcon data-icon="inline-start" />
            Add host
          </Button>
        }
      >
        <TableSearch
          label="Search hosts by name, address or node"
          placeholder="Search name, address, node…"
          value={params.search}
          onSearch={list.setSearch}
        />
        <TableFilter
          label="Filter by tag"
          allLabel="All tags"
          value={params.filters.tag}
          options={tagOptions}
          onChange={(v) => list.setFilter("tag", v)}
        />
        <TableFilter
          label="Filter by connection"
          allLabel="Any connection"
          value={params.filters.health}
          options={HEALTH_OPTIONS}
          onChange={(v) => list.setFilter("health", v)}
        />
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
          title="Hosts couldn't be loaded"
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <>
          <DataTable
            label="Hosts"
            columns={columns}
            rows={query.data?.items}
            rowKey={(host) => host.id}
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
                    <EmptyTitle>No hosts match</EmptyTitle>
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
                    <EmptyTitle>No hosts on this page</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              ) : (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <ServerIcon />
                    </EmptyMedia>
                    <EmptyTitle>No hosts yet</EmptyTitle>
                    <EmptyDescription>
                      Add a Proxmox VE node with an API token, and virtman
                      checks it can reach it.
                    </EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button render={<Link to="/admin/hosts/new" />}>
                      <PlusIcon data-icon="inline-start" />
                      Add host
                    </Button>
                  </EmptyContent>
                </Empty>
              )
            }
          />
          {query.data ? (
            <TablePagination
              noun="hosts"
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

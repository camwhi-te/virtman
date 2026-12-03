import { ReceiptIcon, SearchXIcon } from "lucide-react"
import { useMemo, type ReactNode } from "react"
import { Link } from "react-router"

import { DataTable, type Column } from "@/components/data-table/data-table"
import { TablePagination } from "@/components/data-table/table-pagination"
import { TableFilter, TableSearch, TableToolbar } from "@/components/data-table/table-toolbar"
import { SectionError } from "@/components/feedback/section-error"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { formatPrice } from "@/features/billing/format"
import { formatMib } from "@/features/vms/vm-badges"
import { formatDateTime, timeAgo } from "@/lib/format"
import { listQuery, useListParams } from "@/lib/list-params"
import { useOrders } from "./api"
import { OrderStatusBadge } from "./order-badges"
import type { OrderScope } from "./scope"
import { ORDER_BASE_SORTS, ORDER_STATUSES, type Order } from "./types"

/**
 * Orders, searchable, filterable, sorted and paged on the server: the one
 * order table for both areas. An area adds its own columns (after the
 * hostname) and fixed query parameters, e.g. the admin area's customer.
 */
export function OrdersTable<T extends Order>({
  scope,
  columns: extraColumns = [],
  query: fixed = {},
  prefix = "",
  actions,
  empty,
}: {
  scope: OrderScope
  columns?: Column<T, string>[]
  /** Always sent, e.g. `{ userId }` on a user's page. */
  query?: Record<string, string>
  prefix?: string
  actions?: ReactNode
  empty?: ReactNode
}) {
  const list = useListParams<string, "status">({
    sorts: ORDER_BASE_SORTS,
    defaultSort: "createdAt",
    defaultOrder: "desc",
    filters: ["status"] as const,
    prefix,
  })
  const { params } = list
  const query = useOrders<T>(scope, { ...listQuery(params), ...fixed })
  const noun = scope.noun.toLowerCase()

  const columns = useMemo(
    (): Column<T, string>[] => [
      {
        id: "hostname",
        header: "Machine",
        sortKey: "hostname",
        cell: (o) => (
          <span className="flex flex-col">
            <Link
              to={scope.orderPath(o.id)}
              className="font-medium underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <span translate="no">{o.hostname}</span>
            </Link>
            <span className="text-xs text-muted-foreground">
              {o.packageName} · {o.imageName}
            </span>
          </span>
        ),
      },
      ...extraColumns,
      { id: "status", header: "Status", sortKey: "status", cell: (o) => <OrderStatusBadge status={o.status} /> },
      {
        id: "spec",
        header: "Spec",
        className: "tabular-nums text-sm",
        cell: (o) => `${o.spec.cores} vCPU · ${formatMib(o.spec.memoryMib)} · ${o.spec.diskGib} GiB`,
      },
      {
        id: "amount",
        header: "Price",
        sortKey: "amount",
        className: "tabular-nums whitespace-nowrap",
        cell: (o) => formatPrice(o.amount, o.currency, o.interval, o.intervalCount),
      },
      {
        id: "createdAt",
        header: "Ordered",
        sortKey: "createdAt",
        className: "whitespace-nowrap text-sm",
        cell: (o) => (
          <time dateTime={o.createdAt} title={formatDateTime(o.createdAt)}>
            {timeAgo(o.createdAt)}
          </time>
        ),
      },
    ],
    [extraColumns, scope]
  )

  return (
    <div className="flex flex-col gap-4">
      <TableToolbar actions={actions}>
        <TableSearch label={`Search ${noun}`} placeholder="Search hostname or package…" value={params.search} onSearch={list.setSearch} />
        <TableFilter
          label="Filter by status"
          allLabel="Any status"
          value={params.filters.status}
          options={ORDER_STATUSES}
          onChange={(v) => list.setFilter("status", v)}
        />
        {list.narrowed ? (
          <Button variant="ghost" onClick={list.clear}>
            Clear filters
          </Button>
        ) : null}
      </TableToolbar>

      {query.isError && !query.data ? (
        <SectionError title={`${scope.noun} couldn't be loaded`} error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <>
          <DataTable
            label={scope.noun}
            columns={columns}
            rows={query.data?.items}
            rowKey={(o) => o.id}
            sort={params.sort}
            order={params.order}
            onSort={list.toggleSort}
            loading={query.isPending}
            fetching={query.isFetching && !query.isRefetching}
            empty={
              list.narrowed ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <SearchXIcon />
                    </EmptyMedia>
                    <EmptyTitle>{`No ${noun} match`}</EmptyTitle>
                    <EmptyDescription>Try another search, or clear the filters.</EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button variant="outline" onClick={list.clear}>
                      Clear filters
                    </Button>
                  </EmptyContent>
                </Empty>
              ) : (
                (empty ?? (
                  <Empty>
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <ReceiptIcon />
                      </EmptyMedia>
                      <EmptyTitle>{`No ${noun} yet`}</EmptyTitle>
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

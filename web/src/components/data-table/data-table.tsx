import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon } from "lucide-react"
import type { ReactNode } from "react"

import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type { SortOrder } from "@/lib/list-params"
import { cn } from "@/lib/utils"

export interface Column<T, S extends string = string> {
  id: string
  header: ReactNode
  cell: (row: T) => ReactNode
  /** Makes the header a sort button for this API sort key. */
  sortKey?: S
  className?: string
}

/**
 * A server-sorted, server-paginated table. It renders the rows it's given;
 * the parent owns the query (useListParams + useQuery). While a new page
 * loads, the previous rows stay, dimmed, so the table doesn't jump.
 */
export function DataTable<T, S extends string>({
  label,
  columns,
  rows,
  rowKey,
  sort,
  order,
  onSort,
  loading,
  fetching,
  empty,
}: {
  /** The table's accessible name, e.g. "Users". */
  label: string
  columns: Column<T, S>[]
  rows: T[] | undefined
  rowKey: (row: T) => string
  sort?: S
  order?: SortOrder
  onSort?: (key: S) => void
  /** First load: skeleton rows. */
  loading?: boolean
  /** A refetch with rows already shown. */
  fetching?: boolean
  /** Shown in place of the body when there are no rows. */
  empty: ReactNode
}) {
  return (
    <div
      className={cn(
        "rounded-lg border bg-card transition-opacity",
        fetching && !loading && "opacity-60"
      )}
      aria-busy={loading || fetching || undefined}
    >
      <Table aria-label={label}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {columns.map((column) => {
              const active = !!column.sortKey && column.sortKey === sort
              return (
                <TableHead
                  key={column.id}
                  className={cn("px-3 text-xs tracking-wide text-muted-foreground uppercase", column.className)}
                  aria-sort={active ? (order === "asc" ? "ascending" : "descending") : undefined}
                >
                  {column.sortKey && onSort ? (
                    <SortButton active={active} order={order} onClick={() => onSort(column.sortKey!)}>
                      {column.header}
                    </SortButton>
                  ) : (
                    column.header
                  )}
                </TableHead>
              )
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading ? (
            Array.from({ length: 5 }, (_, i) => (
              <TableRow key={i} className="hover:bg-transparent">
                {columns.map((column) => (
                  <TableCell key={column.id} className="px-3 py-3">
                    <Skeleton className="h-4 w-full max-w-40" />
                  </TableCell>
                ))}
              </TableRow>
            ))
          ) : rows?.length ? (
            rows.map((row) => (
              <TableRow key={rowKey(row)}>
                {columns.map((column) => (
                  <TableCell key={column.id} className={cn("px-3 py-2.5", column.className)}>
                    {column.cell(row)}
                  </TableCell>
                ))}
              </TableRow>
            ))
          ) : (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={columns.length} className="p-0 whitespace-normal">
                {empty}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  )
}

function SortButton({
  active,
  order,
  onClick,
  children,
}: {
  active: boolean
  order?: SortOrder
  onClick: () => void
  children: ReactNode
}) {
  const Icon = !active ? ArrowUpDownIcon : order === "asc" ? ArrowUpIcon : ArrowDownIcon
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "-mx-1.5 inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 uppercase hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        active && "text-foreground"
      )}
    >
      {children}
      <Icon className={cn("size-3.5", !active && "opacity-50")} aria-hidden="true" />
    </button>
  )
}

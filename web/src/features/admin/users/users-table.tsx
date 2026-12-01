import { SearchXIcon, UsersIcon } from "lucide-react"
import { Link, useNavigate } from "react-router"

import { DataTable, type Column } from "@/components/data-table/data-table"
import { TablePagination } from "@/components/data-table/table-pagination"
import { TableFilter, TableSearch, TableToolbar } from "@/components/data-table/table-toolbar"
import { SectionError } from "@/components/feedback/section-error"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { useCurrentUser } from "@/features/auth/api"
import { formatDate, formatDateTime, timeAgo } from "@/lib/format"
import { listQuery, useListParams } from "@/lib/list-params"
import { USER_FILTERS, USER_SORTS, useAdminUsers, type AdminUser, type UserSort } from "./api"
import { CreateUserDialog } from "./create-user-dialog"
import { RoleBadge, StatusBadge } from "./user-badges"

const ROLE_OPTIONS = [
  { value: "admin", label: "Admins" },
  { value: "user", label: "Users" },
]
const STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "disabled", label: "Disabled" },
]

/** Every account: searchable, filterable, sortable and paged on the server. */
export function UsersTable() {
  const list = useListParams({
    sorts: USER_SORTS,
    defaultSort: "createdAt",
    defaultOrder: "desc",
    filters: USER_FILTERS,
  })
  const { params } = list
  const query = useAdminUsers(listQuery(params))
  const { data: me } = useCurrentUser()
  const navigate = useNavigate()

  const columns: Column<AdminUser, UserSort>[] = [
    {
      id: "email",
      header: "Email",
      sortKey: "email",
      cell: (user) => (
        <Link
          to={`/admin/users/${user.id}`}
          className="font-medium underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          {user.email}
        </Link>
      ),
    },
    {
      id: "role",
      header: "Role",
      sortKey: "role",
      cell: (user) => (
        <span className="flex items-center gap-2">
          <RoleBadge role={user.role} />
          {user.id === me?.id ? <span className="text-xs text-muted-foreground">You</span> : null}
        </span>
      ),
    },
    { id: "status", header: "Status", cell: (user) => <StatusBadge disabledAt={user.disabledAt} /> },
    {
      id: "sessions",
      header: "Sessions",
      className: "text-right tabular-nums",
      cell: (user) => user.activeSessions,
    },
    {
      id: "lastActive",
      header: "Last active",
      className: "text-muted-foreground",
      cell: (user) =>
        user.lastActiveAt ? (
          <time dateTime={user.lastActiveAt} title={formatDateTime(user.lastActiveAt)}>
            {timeAgo(user.lastActiveAt)}
          </time>
        ) : (
          "—"
        ),
    },
    {
      id: "createdAt",
      header: "Created",
      sortKey: "createdAt",
      className: "text-muted-foreground",
      cell: (user) => (
        <time dateTime={user.createdAt} title={formatDateTime(user.createdAt)}>
          {formatDate(user.createdAt)}
        </time>
      ),
    },
  ]

  return (
    <div className="flex flex-col gap-4">
      <TableToolbar
        actions={<CreateUserDialog onCreated={(user) => void navigate(`/admin/users/${user.id}`)} />}
      >
        <TableSearch
          label="Search users by email"
          placeholder="Search by email…"
          value={params.search}
          onSearch={list.setSearch}
        />
        <TableFilter
          label="Filter by role"
          allLabel="All roles"
          value={params.filters.role}
          options={ROLE_OPTIONS}
          onChange={(v) => list.setFilter("role", v)}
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
        <SectionError title="Users couldn't be loaded" error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <>
          <DataTable
            label="Users"
            columns={columns}
            rows={query.data?.items}
            rowKey={(user) => user.id}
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
                    <EmptyTitle>No users match</EmptyTitle>
                    <EmptyDescription>Try another search, or clear the filters.</EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button variant="outline" onClick={list.clear}>
                      Clear filters
                    </Button>
                  </EmptyContent>
                </Empty>
              ) : (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <UsersIcon />
                    </EmptyMedia>
                    <EmptyTitle>{params.page > 1 ? "No users on this page" : "No users yet"}</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              )
            }
          />
          {query.data ? (
            <TablePagination
              noun="users"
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

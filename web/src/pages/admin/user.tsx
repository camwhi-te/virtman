import { ChevronLeftIcon, PlusIcon, UserXIcon } from "lucide-react"
import { Link, useParams, useSearchParams } from "react-router"

import { SectionError } from "@/components/feedback/section-error"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ADMIN_ORDER_COLUMNS } from "@/features/admin/billing/order-columns"
import type { AdminOrder } from "@/features/admin/billing/records-api"
import { useAdminUser } from "@/features/admin/users/api"
import { AdminVmsTable } from "@/features/admin/vms/admin-vms-table"
import { RoleBadge, StatusBadge } from "@/features/admin/users/user-badges"
import { AuditLog, SessionLog } from "@/features/admin/users/user-logs"
import { UserActions } from "@/features/admin/users/user-actions"
import { UserOverview } from "@/features/admin/users/user-overview"
import { UserSessions } from "@/features/admin/users/user-sessions"
import { useCurrentUser } from "@/features/auth/api"
import { OrdersTable } from "@/features/orders/orders-table"
import { adminOrderScope } from "@/features/orders/scope"
import { ApiError } from "@/lib/api"

const TABS = ["overview", "vms", "orders", "sessions", "sign-ins", "changes"] as const
type Tab = (typeof TABS)[number]

export default function AdminUserPage() {
  const { id = "" } = useParams()
  const user = useAdminUser(id)
  const { data: me } = useCurrentUser()
  const [searchParams, setSearchParams] = useSearchParams()
  const requested = searchParams.get("tab") as Tab | null
  const tab: Tab = requested && TABS.includes(requested) ? requested : "overview"

  const back = (
    <Link
      to="/admin/users"
      className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ChevronLeftIcon className="size-4" aria-hidden="true" />
      Users
    </Link>
  )

  if (user.isPending) {
    return (
      <div role="status" aria-label="Loading user…">
        {back}
        <Skeleton className="mb-2 h-8 w-72" />
        <Skeleton className="mb-8 h-5 w-40" />
        <Skeleton className="h-64" />
      </div>
    )
  }

  if (user.isError) {
    const gone = user.error instanceof ApiError && (user.error.status === 404 || user.error.status === 400)
    return (
      <>
        {back}
        {gone ? (
          <Empty className="border border-dashed">
            <title>User not found – virtman</title>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <UserXIcon />
              </EmptyMedia>
              <EmptyTitle>This user doesn't exist</EmptyTitle>
              <EmptyDescription>They may have been deleted. Their history is still in the logs.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button variant="outline" render={<Link to="/admin/users" />}>
                Back to users
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <SectionError title="This user couldn't be loaded" error={user.error} onRetry={() => void user.refetch()} />
        )}
      </>
    )
  }

  const account = user.data
  const isSelf = account.id === me?.id

  return (
    <>
      <title>{`${account.email} – Users – virtman`}</title>
      {back}
      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="truncate text-2xl font-semibold tracking-tight">{account.email}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <RoleBadge role={account.role} />
            <StatusBadge disabledAt={account.disabledAt} />
            {isSelf ? <span className="text-sm text-muted-foreground">This is you</span> : null}
          </div>
        </div>
        <UserActions user={account} isSelf={isSelf} />
      </div>

      <Tabs
        value={tab}
        onValueChange={(next) =>
          setSearchParams(
            (current) => {
              const params = new URLSearchParams(current)
              if (next === "overview") params.delete("tab")
              else params.set("tab", String(next))
              return params
            },
            { replace: true }
          )
        }
        className="gap-6"
      >
        <TabsList variant="line" className="w-full justify-start overflow-x-auto border-b">
          <TabsTrigger value="overview" className="flex-none">
            Overview
          </TabsTrigger>
          <TabsTrigger value="vms" className="flex-none">
            VMs
          </TabsTrigger>
          <TabsTrigger value="orders" className="flex-none">
            Orders
          </TabsTrigger>
          <TabsTrigger value="sessions" className="flex-none">
            Sessions
            <span className="rounded-sm bg-muted px-1.5 text-xs tabular-nums">{account.activeSessions}</span>
          </TabsTrigger>
          <TabsTrigger value="sign-ins" className="flex-none">
            Sign-in history
          </TabsTrigger>
          <TabsTrigger value="changes" className="flex-none">
            Account changes
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <UserOverview user={account} isSelf={isSelf} />
        </TabsContent>
        <TabsContent value="vms">
          {/* Mounted only on this tab, so the user page doesn't load VMs it isn't showing. */}
          {tab === "vms" ? (
            <AdminVmsTable
              ownerId={account.id}
              actions={
                <Button render={<Link to={`/admin/vms/new?owner=${account.id}`} />}>
                  <PlusIcon data-icon="inline-start" />
                  New VM for them
                </Button>
              }
            />
          ) : null}
        </TabsContent>
        <TabsContent value="orders">
          {tab === "orders" ? (
            <OrdersTable<AdminOrder> scope={adminOrderScope} columns={ADMIN_ORDER_COLUMNS.slice(1)} query={{ userId: account.id }} prefix="o." />
          ) : null}
        </TabsContent>
        <TabsContent value="sessions">
          <UserSessions user={account} isSelf={isSelf} />
        </TabsContent>
        <TabsContent value="sign-ins">
          <SessionLog userId={account.id} />
        </TabsContent>
        <TabsContent value="changes">
          <AuditLog userId={account.id} />
        </TabsContent>
      </Tabs>
    </>
  )
}

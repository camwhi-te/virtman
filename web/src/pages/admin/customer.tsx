import { ChevronLeftIcon, ExternalLinkIcon, RefreshCwIcon } from "lucide-react"
import { Link, useParams } from "react-router"

import { SectionError } from "@/components/feedback/section-error"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { BillingLog } from "@/features/admin/billing/billing-log"
import { ADMIN_ORDER_COLUMNS } from "@/features/admin/billing/order-columns"
import { InvoicesTable, PaymentsTable, stripeUrl, SubscriptionsTable } from "@/features/admin/billing/records"
import { useRecord, useRecordAction, type AdminOrder } from "@/features/admin/billing/records-api"
import { describeAdminError } from "@/features/admin/describe-error"
import { formatMoney } from "@/features/billing/format"
import { OrdersTable } from "@/features/orders/orders-table"
import { adminOrderScope } from "@/features/orders/scope"
import { Facts } from "@/features/vms/vm-overview"
import { VmTabs } from "@/features/vms/vm-page"
import { formatDateTime } from "@/lib/format"

/** One Stripe customer: who they are in virtman, and everything they've bought and paid. */
export default function AdminCustomerPage() {
  const { id = "" } = useParams()
  const query = useRecord("customers", id)
  const refresh = useRecordAction("customers", "refresh")
  const back = (
    <Link to="/admin/customers" className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ChevronLeftIcon className="size-4" aria-hidden="true" />
      Customers
    </Link>
  )
  if (query.isPending) {
    return (
      <div role="status" aria-label="Loading customer…">
        {back}
        <Skeleton className="mb-8 h-8 w-72" />
        <Skeleton className="h-64" />
      </div>
    )
  }
  if (query.isError) {
    return (
      <>
        {back}
        <SectionError title="This customer couldn't be loaded" error={query.error} onRetry={() => void query.refetch()} />
      </>
    )
  }
  const c = query.data
  const scoped = { customerId: c.id }
  return (
    <>
      <title>{`${c.email ?? c.id} – Customers – virtman`}</title>
      {back}
      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="truncate text-2xl font-semibold tracking-tight">{c.email ?? c.id}</h1>
          <p className="font-mono text-sm text-muted-foreground">{c.id}</p>
          <div className="flex flex-wrap gap-2">
            {c.deleted ? <Badge variant="secondary">Deleted on Stripe</Badge> : null}
            {c.delinquent ? <Badge variant="destructive">Delinquent</Badge> : null}
            {c.livemode ? null : <Badge variant="secondary">Test mode</Badge>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" render={<a href={stripeUrl(`customers/${c.id}`, c.livemode)} target="_blank" rel="noreferrer" />}>
            <ExternalLinkIcon data-icon="inline-start" />
            Open in Stripe
          </Button>
          <Button
            variant="outline"
            disabled={refresh.isPending}
            onClick={() =>
              refresh.mutate(
                { id: c.id },
                {
                  onSuccess: () => toast.add({ title: "Read again from Stripe", description: "With their subscriptions, invoices and payments.", type: "success" }),
                  onError: (error) => toast.add({ title: "Couldn't refresh", description: describeAdminError(error, "customer"), type: "error" }),
                }
              )
            }
          >
            {refresh.isPending ? <Spinner data-icon="inline-start" /> : <RefreshCwIcon data-icon="inline-start" />}
            Refresh
          </Button>
        </div>
      </div>
      <VmTabs
        tabs={[
          {
            value: "overview",
            label: "Overview",
            content: (
              <Card className="max-w-2xl">
                <CardHeader>
                  <CardTitle>Customer</CardTitle>
                </CardHeader>
                <CardContent>
                  <Facts
                    rows={[
                      ["Name", c.name ?? "—"],
                      ["Email", c.email ?? "—"],
                      [
                        "virtman user",
                        c.userId ? (
                          <Link key="u" to={`/admin/users/${c.userId}`} className="underline-offset-4 hover:underline">
                            {c.userEmail}
                          </Link>
                        ) : (
                          "Not linked"
                        ),
                      ],
                      ["Balance", c.currency ? formatMoney(c.balance, c.currency) : "—"],
                      ["Created", formatDateTime(c.createdAt)],
                      ["Last read from Stripe", formatDateTime(c.syncedAt)],
                    ]}
                  />
                </CardContent>
              </Card>
            ),
          },
          ...(c.userId
            ? [
                {
                  value: "orders",
                  label: "Orders",
                  content: <OrdersTable<AdminOrder> scope={adminOrderScope} columns={ADMIN_ORDER_COLUMNS.slice(1)} query={{ userId: c.userId }} prefix="o." />,
                },
              ]
            : []),
          { value: "subscriptions", label: "Subscriptions", content: <SubscriptionsTable query={scoped} prefix="s." /> },
          { value: "invoices", label: "Invoices", content: <InvoicesTable query={scoped} prefix="i." /> },
          { value: "payments", label: "Payments", content: <PaymentsTable query={scoped} prefix="p." /> },
          { value: "history", label: "History", content: <BillingLog subjectType="customer" subjectId={c.id} /> },
        ]}
      />
    </>
  )
}

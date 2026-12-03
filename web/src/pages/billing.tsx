import { ExternalLinkIcon, PlusIcon, ReceiptIcon } from "lucide-react"
import { Link } from "react-router"

import { describeActionError } from "@/components/feedback/error-message"
import { PageHeader } from "@/components/layout/page-header"
import { Button } from "@/components/ui/button"
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { OrdersTable } from "@/features/orders/orders-table"
import { clientOrderScope } from "@/features/orders/scope"
import { useBillingPortal } from "@/features/store/api"

/**
 * The user's billing: their orders here, and everything about paying
 * (invoices, receipts, cards, cancelling) in Stripe's Customer Portal.
 */
export default function BillingPage() {
  const portal = useBillingPortal()
  const opening = portal.isPending || portal.isSuccess
  return (
    <>
      <PageHeader
        title="Billing"
        description="Your orders, subscriptions and payments."
        actions={
          <Button variant="outline" render={<Link to="/order" />}>
            <PlusIcon data-icon="inline-start" />
            New machine
          </Button>
        }
      />
      <Card className="mb-10">
        <CardHeader className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <CardTitle>Invoices, payment methods and subscriptions</CardTitle>
            <CardDescription>Download invoices, change your card, or cancel a subscription on Stripe's secure billing page.</CardDescription>
          </div>
          <Button
            disabled={opening}
            aria-busy={opening || undefined}
            onClick={() =>
              portal.mutate(undefined, {
                onError: (error) => toast.add({ title: "Couldn't open billing", description: describeActionError(error, { noun: "account", forbidden: "You can't manage billing." }), type: "error" }),
              })
            }
          >
            {opening ? <Spinner data-icon="inline-start" /> : <ExternalLinkIcon data-icon="inline-start" />}
            Manage billing
          </Button>
        </CardHeader>
      </Card>
      <h2 className="mb-4 text-lg font-semibold tracking-tight">Orders</h2>
      <OrdersTable
        scope={clientOrderScope}
        empty={
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ReceiptIcon />
              </EmptyMedia>
              <EmptyTitle>No orders yet</EmptyTitle>
              <EmptyDescription>Machines you order appear here.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button render={<Link to="/order" />}>Order a machine</Button>
            </EmptyContent>
          </Empty>
        }
      />
    </>
  )
}

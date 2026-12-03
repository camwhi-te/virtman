import { CircleAlertIcon, RotateCcwIcon } from "lucide-react"
import { Link, useParams } from "react-router"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { describeAdminError } from "@/features/admin/describe-error"
import { BillingLog } from "@/features/admin/billing/billing-log"
import { useRetryOrder, type AdminOrder } from "@/features/admin/billing/records-api"
import { Facts } from "@/features/vms/vm-overview"
import { useCancelOrder, useOrder } from "@/features/orders/api"
import { OrderBillingCard, OrderHeader, OrderMachineCard, OrderPage, OrderProgress, OrderSummaryCard } from "@/features/orders/order-page"
import { adminOrderScope } from "@/features/orders/scope"
import { SETTLING } from "@/features/orders/types"
import { VmTabs } from "@/features/vms/vm-page"

const scope = adminOrderScope

function AdminOrderActions({ order }: { order: AdminOrder }) {
  const retry = useRetryOrder(order.id)
  const cancel = useCancelOrder<AdminOrder>(scope, order.id)
  return (
    <>
      {order.status === "failed" ? (
        <Button
          disabled={retry.isPending}
          onClick={() =>
            retry.mutate(undefined, {
              onSuccess: ({ retried }) =>
                toast.add({ title: retried ? "Setting it up again" : "Not retried", description: retried ? undefined : "It isn't failed any more.", type: retried ? "success" : "info" }),
              onError: (error) => toast.add({ title: "Couldn't retry", description: describeAdminError(error, "order"), type: "error" }),
            })
          }
        >
          {retry.isPending ? <Spinner data-icon="inline-start" /> : <RotateCcwIcon data-icon="inline-start" />}
          Retry setup
        </Button>
      ) : null}
      {order.status === "checkout" ? (
        <Button
          variant="outline"
          disabled={cancel.isPending}
          onClick={() =>
            cancel.mutate(undefined, {
              onSuccess: () => toast.add({ title: "Order cancelled", type: "success" }),
              onError: (error) => toast.add({ title: "Couldn't cancel", description: describeAdminError(error, "order"), type: "error" }),
            })
          }
        >
          Cancel order
        </Button>
      ) : null}
    </>
  )
}

/** What only admins see: who, where, Stripe's ids, and what went wrong. */
function AdminOrderCard({ order }: { order: AdminOrder }) {
  const mono = (v: string | null) => (v ? <span className="font-mono text-xs">{v}</span> : "—")
  return (
    <Card>
      <CardHeader>
        <CardTitle>Behind the scenes</CardTitle>
      </CardHeader>
      <CardContent>
        <Facts
          rows={[
            ["Customer", order.userId ? <Link key="u" to={`/admin/users/${order.userId}`} className="underline-offset-4 hover:underline">{order.userEmail}</Link> : "Deleted user"],
            ["Stripe customer", order.customerId ? <Link key="c" to={`/admin/customers/${order.customerId}`} className="font-mono text-xs underline-offset-4 hover:underline">{order.customerId}</Link> : "—"],
            ["Subscription", order.subscriptionId ? <Link key="s" to={`/admin/subscriptions?search=${order.subscriptionId}`} className="font-mono text-xs underline-offset-4 hover:underline">{order.subscriptionId}</Link> : "—"],
            ["Checkout session", mono(order.checkoutSessionId)],
            ["Host", order.hostId ? <Link key="h" to={`/admin/hosts/${order.hostId}`} className="underline-offset-4 hover:underline">{order.hostName}</Link> : "—"],
            ["VM", order.vmId ? <Link key="v" to={`/admin/vms/${order.vmId}`} className="underline-offset-4 hover:underline">{order.vmName ?? order.vmId}</Link> : "—"],
            ["Setup attempts", String(order.attempts)],
            ["Order id", mono(order.id)],
          ]}
        />
      </CardContent>
    </Card>
  )
}

export default function AdminOrderPage() {
  const { id = "" } = useParams()
  const query = useOrder<AdminOrder>(scope, id)
  return (
    <OrderPage scope={scope} query={query}>
      {(order) => (
        <>
          <OrderHeader order={order} actions={<AdminOrderActions order={order} />} />
          {SETTLING.includes(order.status) || order.status === "failed" ? <OrderProgress order={order} /> : null}
          {order.error && (order.status === "failed" || order.status === "provisioning" || order.status === "paid") ? (
            <Alert variant="destructive" className="mb-6">
              <CircleAlertIcon aria-hidden="true" />
              <AlertTitle>{order.status === "failed" ? "Setup failed" : `Last attempt failed (attempt ${order.attempts})`}</AlertTitle>
              <AlertDescription className="font-mono text-xs">{order.error}</AlertDescription>
            </Alert>
          ) : null}
          <VmTabs
            tabs={[
              {
                value: "overview",
                label: "Overview",
                content: (
                  <div className="grid gap-6 md:grid-cols-2">
                    <OrderMachineCard order={order} scope={scope} />
                    <AdminOrderCard order={order} />
                    <OrderSummaryCard order={order} />
                    <OrderBillingCard order={order} />
                  </div>
                ),
              },
              { value: "history", label: "History", content: <BillingLog subjectType="order" subjectId={order.id} /> },
            ]}
          />
        </>
      )}
    </OrderPage>
  )
}

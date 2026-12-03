import { CircleAlertIcon, CircleCheckIcon } from "lucide-react"
import { useParams, useSearchParams } from "react-router"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toast"
import { describeActionError } from "@/components/feedback/error-message"
import { useCancelOrder, useOrder } from "@/features/orders/api"
import { OrderBillingCard, OrderHeader, OrderMachineCard, OrderPage, OrderProgress, OrderSummaryCard } from "@/features/orders/order-page"
import { clientOrderScope } from "@/features/orders/scope"
import { SETTLING, type Order } from "@/features/orders/types"
import { useBillingPortal } from "@/features/store/api"

const scope = clientOrderScope

/** Pay again (it's still open on Stripe) or give up on an unpaid order. */
function CheckoutActions({ order }: { order: Order }) {
  const cancel = useCancelOrder(scope, order.id)
  if (order.status !== "checkout") return null
  return (
    <>
      {order.checkoutUrl ? <Button render={<a href={order.checkoutUrl} />}>Pay now</Button> : null}
      <Button
        variant="outline"
        disabled={cancel.isPending}
        onClick={() =>
          cancel.mutate(undefined, {
            onSuccess: () => toast.add({ title: "Order cancelled", type: "success" }),
            onError: (error) => toast.add({ title: "Couldn't cancel the order", description: describeActionError(error, { noun: "order", forbidden: scope.forbidden }), type: "error" }),
          })
        }
      >
        Cancel order
      </Button>
    </>
  )
}

function ManageBilling() {
  const portal = useBillingPortal()
  return (
    <Button
      variant="outline"
      disabled={portal.isPending || portal.isSuccess}
      onClick={() =>
        portal.mutate(undefined, {
          onError: (error) => toast.add({ title: "Couldn't open billing", description: describeActionError(error, { noun: "account", forbidden: "You can't manage billing." }), type: "error" }),
        })
      }
    >
      Manage billing
    </Button>
  )
}

/** What happened at checkout, and what happens next. */
function StatusNote({ order, returned }: { order: Order; returned: string | null }) {
  if (order.status === "checkout" && returned === "cancelled") {
    return (
      <Alert className="mb-6">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>Payment not finished</AlertTitle>
        <AlertDescription>Nothing was charged. Pay now to set up the machine, or cancel the order.</AlertDescription>
      </Alert>
    )
  }
  if (order.status === "failed") {
    return (
      <Alert variant="destructive" className="mb-6">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>We couldn't set up this machine</AlertTitle>
        <AlertDescription>We've been told and will sort it out. You'll hear from us; there's nothing you need to do.</AlertDescription>
      </Alert>
    )
  }
  if (order.status === "expired" || order.status === "cancelled") {
    return (
      <Alert className="mb-6">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{order.status === "expired" ? "This order wasn't paid in time" : "This order was cancelled"}</AlertTitle>
        <AlertDescription>Nothing was charged. Order again whenever you're ready.</AlertDescription>
      </Alert>
    )
  }
  if (order.status === "active" && returned === "done") {
    return (
      <Alert className="mb-6">
        <CircleCheckIcon aria-hidden="true" className="text-online" />
        <AlertTitle>Your machine is ready</AlertTitle>
        <AlertDescription>Sign in with the key or password you gave.</AlertDescription>
      </Alert>
    )
  }
  return null
}

/** One of the user's orders: its progress after checkout, then its plan, billing and machine. */
export default function OrderStatusPage() {
  const { id = "" } = useParams()
  const [searchParams] = useSearchParams()
  const query = useOrder(scope, id)
  return (
    <OrderPage scope={scope} query={query}>
      {(order) => (
        <>
          <OrderHeader
            order={order}
            actions={order.status === "checkout" ? <CheckoutActions order={order} /> : order.subscription ? <ManageBilling /> : null}
          />
          {SETTLING.includes(order.status) || order.status === "failed" ? <OrderProgress order={order} /> : null}
          <StatusNote order={order} returned={searchParams.get("checkout")} />
          <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
            <OrderMachineCard order={order} scope={scope} />
            <OrderSummaryCard order={order} />
            <OrderBillingCard order={order} />
          </div>
        </>
      )}
    </OrderPage>
  )
}

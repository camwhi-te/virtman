import type { UseQueryResult } from "@tanstack/react-query"
import { CheckIcon, ChevronLeftIcon, ReceiptIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Link } from "react-router"

import { SectionError } from "@/components/feedback/section-error"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { formatMoney, formatPrice, periodLabel } from "@/features/billing/format"
import { formatMib } from "@/features/vms/vm-badges"
import { Facts } from "@/features/vms/vm-overview"
import { ApiError } from "@/lib/api"
import { formatDate, formatDateTime } from "@/lib/format"
import { cn } from "@/lib/utils"
import { OrderStatusBadge } from "./order-badges"
import type { OrderScope } from "./scope"
import type { Order } from "./types"

/**
 * One order's page in either area: the back link, loading, "doesn't exist"
 * (also someone else's order in the client area) or a failed load, then
 * `children` with the order. Compose the rest from the pieces below.
 */
export function OrderPage<T extends Order>({
  scope,
  query,
  children,
}: {
  scope: OrderScope
  query: UseQueryResult<T>
  children: (order: T) => ReactNode
}) {
  const back = (
    <Link to={scope.listPath} className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ChevronLeftIcon className="size-4" aria-hidden="true" />
      {scope.noun}
    </Link>
  )
  if (query.isPending) {
    return (
      <div role="status" aria-label="Loading order…">
        {back}
        <Skeleton className="mb-2 h-8 w-72" />
        <Skeleton className="mb-8 h-5 w-40" />
        <Skeleton className="h-64" />
      </div>
    )
  }
  if (query.isError) {
    const gone = query.error instanceof ApiError && (query.error.status === 404 || query.error.status === 400)
    return (
      <>
        {back}
        {gone ? (
          <Empty className="border border-dashed">
            <title>Order not found – virtman</title>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ReceiptIcon />
              </EmptyMedia>
              <EmptyTitle>This order doesn't exist</EmptyTitle>
              <EmptyDescription>Check the link, or find it in the list.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button variant="outline" render={<Link to={scope.listPath} />}>
                {`Back to ${scope.noun.toLowerCase()}`}
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <SectionError title="This order couldn't be loaded" error={query.error} onRetry={() => void query.refetch()} />
        )}
      </>
    )
  }
  return (
    <>
      <title>{`${query.data.hostname} – ${scope.noun} – virtman`}</title>
      {back}
      {children(query.data)}
    </>
  )
}

/** The hostname, what it is, its status, and actions. */
export function OrderHeader({ order, actions, subtitle }: { order: Order; actions?: ReactNode; subtitle?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-2">
        <h1 className="truncate text-2xl font-semibold tracking-tight" translate="no">
          {order.hostname}
        </h1>
        <p className="text-sm text-muted-foreground">
          {order.packageName} · {order.imageName} · ordered {formatDateTime(order.createdAt)}
          {subtitle}
        </p>
        <div>
          <OrderStatusBadge status={order.status} />
        </div>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}

const STEPS = [
  { key: "ordered", label: "Ordered" },
  { key: "paid", label: "Paid" },
  { key: "setup", label: "Setting up" },
  { key: "ready", label: "Ready" },
] as const

/** Where the order is on its way to a running machine, while it's on its way. */
export function OrderProgress({ order }: { order: Order }) {
  // Steps finished; the next one is the one in progress.
  const done = order.status === "checkout" ? 0 : order.status === "paid" || order.status === "provisioning" || order.status === "failed" ? 2 : STEPS.length
  const failed = order.status === "failed"
  return (
    <ol aria-label="Progress" className="mb-8 grid grid-cols-4 gap-2">
      {STEPS.map((step, i) => {
        const finished = i < done
        const current = i === done
        return (
          <li key={step.key} aria-current={current ? "step" : undefined} className="flex flex-col gap-2">
            <span className={cn("h-1 rounded-full bg-muted", finished && "bg-online", current && (failed ? "bg-destructive" : "bg-signal"))} />
            <span className={cn("flex items-center gap-1.5 text-sm", finished || current ? "text-foreground" : "text-muted-foreground")}>
              {finished ? <CheckIcon className="size-3.5 text-online" aria-hidden="true" /> : current && !failed ? <Spinner className="size-3.5" /> : null}
              {step.label}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/** What was bought: the package, its add-ons and what it all comes to. */
export function OrderSummaryCard({ order }: { order: Order }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Plan</CardTitle>
        <CardDescription>{periodLabel(order.interval, order.intervalCount)} billing</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Facts
          rows={[
            ["Package", order.packageName],
            ["Operating system", order.imageName],
            ["CPU", `${order.spec.cores} vCPU`],
            ["Memory", formatMib(order.spec.memoryMib)],
            ["Disk", `${order.spec.diskGib} GiB`],
            ["IPv4", `${order.spec.ipv4} address${order.spec.ipv4 === 1 ? "" : "es"}`],
            ...order.addons.map((a): [string, ReactNode] => [a.name, `× ${a.quantity}`]),
            ["Price", <strong key="p">{formatPrice(order.amount, order.currency, order.interval, order.intervalCount)}</strong>],
          ]}
        />
      </CardContent>
    </Card>
  )
}

/** The subscription's state, renewal, and when a cancelled machine is deleted. */
export function OrderBillingCard({ order, children }: { order: Order; children?: ReactNode }) {
  const sub = order.subscription
  const rows: [string, ReactNode][] = [
    ["Subscription", sub ? SUB_LABEL[sub.status] ?? sub.status : "Not started"],
  ]
  if (sub?.currentPeriodEnd && sub.status !== "canceled") {
    rows.push([sub.cancelAtPeriodEnd ? "Ends" : "Renews", formatDate(sub.currentPeriodEnd)])
  }
  if (order.paidAt) rows.push(["First paid", formatDateTime(order.paidAt)])
  if (order.suspendedAt) rows.push(["Suspended", formatDateTime(order.suspendedAt)])
  if (order.terminateAfter && order.status === "suspended") rows.push(["Deleted on", formatDate(order.terminateAfter)])
  if (order.terminatedAt) rows.push(["Deleted", formatDateTime(order.terminatedAt)])
  return (
    <Card>
      <CardHeader>
        <CardTitle>Billing</CardTitle>
        <CardDescription>{formatMoney(order.amount, order.currency)} each {order.intervalCount === 1 ? order.interval : `${order.intervalCount} ${order.interval}s`}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Facts rows={rows} />
        {children}
      </CardContent>
    </Card>
  )
}

const SUB_LABEL: Record<string, string> = {
  active: "Active",
  trialing: "Trial",
  past_due: "Payment overdue",
  unpaid: "Unpaid",
  canceled: "Cancelled",
  incomplete: "Waiting for payment",
  incomplete_expired: "Never paid",
  paused: "Paused",
}

/** The machine it made: its addresses, and a link to it. */
export function OrderMachineCard({ order, scope, children }: { order: Order; scope: OrderScope; children?: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Machine</CardTitle>
        <CardDescription>
          {order.vmId ? "Your server and how to reach it." : order.status === "terminated" ? "It has been deleted." : "It appears here once it's set up."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Facts
          rows={[
            ["Hostname", <span key="h" translate="no" className="font-mono">{order.hostname}</span>],
            [
              order.addresses.length > 1 ? "IPv4 addresses" : "IPv4 address",
              order.addresses.length ? (
                <ul key="a" translate="no" className="flex flex-col font-mono">
                  {order.addresses.map((a) => <li key={a}>{a}</li>)}
                </ul>
              ) : (
                "—"
              ),
            ],
          ]}
        />
        {order.vmId ? (
          <div>
            <Button variant="outline" render={<Link to={scope.vmPath(order.vmId)} />}>
              Open machine
            </Button>
          </div>
        ) : null}
        {children}
      </CardContent>
    </Card>
  )
}

import type { Column } from "@/components/data-table/data-table"
import { formatMoney } from "@/features/billing/format"
import { listQuery } from "@/lib/list-params"
import { ChangeLines, LogView, actorColumn, eventColumn, ipColumn, useLogParams, whenColumn, type EventInfo, type LogSort } from "../log-view"
import { describeChanges } from "../users/log-events"
import { useBillingLog, type BillingLogEntry } from "./records-api"

export const BILLING_EVENTS: Record<string, EventInfo> = {
  "order.created": { label: "Ordered", tone: "neutral" },
  "order.paid": { label: "Paid", tone: "good" },
  "order.provisioned": { label: "Set up", tone: "good" },
  "order.failed": { label: "Setup failed", tone: "bad" },
  "order.retried": { label: "Retried", tone: "neutral" },
  "order.interrupted": { label: "Interrupted", tone: "warn" },
  "order.suspended": { label: "Suspended", tone: "warn" },
  "order.unsuspended": { label: "Restored", tone: "good" },
  "order.cancelled": { label: "Cancelled", tone: "warn" },
  "order.terminated": { label: "Machine deleted", tone: "bad" },
  "order.abandoned": { label: "Abandoned", tone: "neutral" },
  "order.expired": { label: "Checkout expired", tone: "neutral" },
  "customer.created": { label: "Customer created", tone: "neutral" },
  "customer.changed": { label: "Customer changed", tone: "neutral" },
  "customer.portal-opened": { label: "Opened billing portal", tone: "neutral" },
  "subscription.created": { label: "Subscription created", tone: "neutral" },
  "subscription.changed": { label: "Subscription changed", tone: "neutral" },
  "subscription.cancelled": { label: "Subscription cancelled", tone: "warn" },
  "subscription.cancel-scheduled": { label: "Cancel scheduled", tone: "warn" },
  "subscription.resumed": { label: "Subscription resumed", tone: "good" },
  "invoice.created": { label: "Invoice created", tone: "neutral" },
  "invoice.changed": { label: "Invoice changed", tone: "neutral" },
  "invoice.voided": { label: "Invoice voided", tone: "warn" },
  "payment.created": { label: "Payment", tone: "good" },
  "payment.changed": { label: "Payment changed", tone: "neutral" },
  "payment.refunded": { label: "Refunded", tone: "warn" },
  "product.created": { label: "Created", tone: "good" },
  "product.updated": { label: "Updated", tone: "neutral" },
  "product.changed": { label: "Changed on Stripe", tone: "neutral" },
  "price.created": { label: "Price added", tone: "good" },
  "price.changed": { label: "Price changed", tone: "neutral" },
  "price.archived": { label: "Price archived", tone: "warn" },
  "price.restored": { label: "Price restored", tone: "good" },
  "image.created": { label: "Created", tone: "good" },
  "image.updated": { label: "Updated", tone: "neutral" },
  "image.deleted": { label: "Deleted", tone: "bad" },
}

const FIELD_LABELS: Record<string, string> = {
  status: "Status",
  error: "Error",
  attempt: "Attempt",
  reason: "Why",
  subscription: "Subscription",
  subscriptionId: "Subscription",
  terminateAfter: "Deleted after",
  vmId: "VM",
  vmName: "VM",
  hostName: "Host",
  addresses: "Addresses",
  cancelAtPeriodEnd: "Cancels at period end",
  currentPeriodEnd: "Period ends",
  amountRefunded: "Refunded",
  when: "When",
}

function describeEntry(entry: BillingLogEntry): string[] {
  const details = { ...(entry.details ?? {}) }
  // Amounts are in minor units; show them as money where the currency is known.
  const currency = typeof details.currency === "string" ? details.currency : null
  for (const key of ["amount", "amountTotal", "total"]) {
    if (currency && typeof details[key] === "number") details[key] = formatMoney(details[key], currency)
  }
  delete details.currency
  return describeChanges(details, FIELD_LABELS)
}

/** log_billing for one order, customer, subscription, product…: what happened to it, and who did it. */
export function BillingLog({ subjectType, subjectId }: { subjectType: string; subjectId: string }) {
  const list = useLogParams("bl.")
  const query = useBillingLog(subjectType, subjectId, listQuery(list.params))
  const columns: Column<BillingLogEntry, LogSort>[] = [
    whenColumn(),
    eventColumn(BILLING_EVENTS),
    {
      id: "changes",
      header: "Details",
      className: "whitespace-normal min-w-56 break-words",
      cell: (entry) => <ChangeLines lines={describeEntry(entry)} />,
    },
    {
      ...actorColumn(),
      cell: (entry) =>
        entry.actorEmail ? (
          <span>
            {entry.actorEmail}
            {entry.via === "client" ? <span className="text-muted-foreground"> (client area)</span> : null}
          </span>
        ) : (
          <span className="text-muted-foreground">{entry.via === "stripe" ? "Stripe" : entry.via === "cli" ? "CLI" : "virtman"}</span>
        ),
    },
    ipColumn(),
  ]
  return (
    <LogView
      label="Billing history"
      noun="events"
      list={list}
      query={query}
      columns={columns}
      events={BILLING_EVENTS}
      searchPlaceholder="Search email or IP…"
    />
  )
}

import {
  BanIcon,
  ExternalLinkIcon,
  FileDownIcon,
  MoreHorizontalIcon,
  PlayIcon,
  RefreshCwIcon,
  SearchXIcon,
  UndoIcon,
  WalletIcon,
  XCircleIcon,
} from "lucide-react"
import { useState, type ReactNode } from "react"
import { Link } from "react-router"

import { DataTable, type Column } from "@/components/data-table/data-table"
import { TablePagination } from "@/components/data-table/table-pagination"
import { TableFilter, TableSearch, TableToolbar } from "@/components/data-table/table-toolbar"
import { SectionError } from "@/components/feedback/section-error"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { describeInterval, formatMoney } from "@/features/billing/format"
import { formatDate, formatDateTime, timeAgo } from "@/lib/format"
import { listQuery, useListParams } from "@/lib/list-params"
import { cn } from "@/lib/utils"
import { describeAdminError } from "../describe-error"
import {
  useRecordAction,
  useRecords,
  type Customer,
  type Invoice,
  type Payment,
  type RecordKind,
  type Subscription,
} from "./records-api"

// ---------------------------------------------------------------------- badges

type Tone = "good" | "warn" | "bad" | "neutral"
const LAMP: Record<Tone, string> = { good: "bg-online", warn: "bg-signal", bad: "bg-destructive", neutral: "bg-offline" }

function ToneBadge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <Badge variant="outline" className="gap-1.5">
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", LAMP[tone])} />
      {children}
    </Badge>
  )
}

export const SUBSCRIPTION_STATUSES: Record<string, { label: string; tone: Tone }> = {
  active: { label: "Active", tone: "good" },
  trialing: { label: "Trial", tone: "good" },
  past_due: { label: "Past due", tone: "warn" },
  unpaid: { label: "Unpaid", tone: "bad" },
  canceled: { label: "Cancelled", tone: "neutral" },
  incomplete: { label: "Incomplete", tone: "warn" },
  incomplete_expired: { label: "Expired", tone: "neutral" },
  paused: { label: "Paused", tone: "warn" },
}
const INVOICE_STATUSES: Record<string, { label: string; tone: Tone }> = {
  draft: { label: "Draft", tone: "neutral" },
  open: { label: "Open", tone: "warn" },
  paid: { label: "Paid", tone: "good" },
  uncollectible: { label: "Uncollectible", tone: "bad" },
  void: { label: "Void", tone: "neutral" },
}
const PAYMENT_STATUSES: Record<string, { label: string; tone: Tone }> = {
  succeeded: { label: "Succeeded", tone: "good" },
  pending: { label: "Pending", tone: "warn" },
  failed: { label: "Failed", tone: "bad" },
  refunded: { label: "Refunded", tone: "neutral" },
}

const options = (statuses: Record<string, { label: string }>) => Object.entries(statuses).map(([value, { label }]) => ({ value, label }))

function StatusBadge({ statuses, status }: { statuses: Record<string, { label: string; tone: Tone }>; status: string | null }) {
  const info = (status && statuses[status]) || { label: status ?? "—", tone: "neutral" as Tone }
  return <ToneBadge tone={info.tone}>{info.label}</ToneBadge>
}

export function SubscriptionBadges({ sub }: { sub: Subscription }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <StatusBadge statuses={SUBSCRIPTION_STATUSES} status={sub.status} />
      {sub.cancelAtPeriodEnd && sub.status !== "canceled" ? <Badge variant="secondary">Cancels at period end</Badge> : null}
      {sub.livemode ? null : <Badge variant="secondary">Test</Badge>}
    </span>
  )
}

export function PaymentBadge({ payment }: { payment: Payment }) {
  if (payment.amountRefunded > 0 && !payment.refunded) return <ToneBadge tone="warn">Partly refunded</ToneBadge>
  return <StatusBadge statuses={PAYMENT_STATUSES} status={payment.refunded ? "refunded" : payment.status} />
}

/** The object on Stripe's dashboard, in test or live mode as it was made. */
export function stripeUrl(path: string, livemode: boolean): string {
  return `https://dashboard.stripe.com/${livemode ? "" : "test/"}${path}`
}

const linkClass =
  "font-medium underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"

/** Who a record belongs to: the virtman user when linked, else Stripe's email. */
function Who({ userId, userEmail, email }: { userId: string | null; userEmail: string | null; email: string | null }) {
  if (userId && userEmail) {
    return (
      <Link to={`/admin/users/${userId}`} className={linkClass}>
        {userEmail}
      </Link>
    )
  }
  return <span className="text-muted-foreground">{email ?? "—"}</span>
}

const when = (iso: string | null) =>
  iso ? (
    <time dateTime={iso} title={formatDateTime(iso)}>
      {timeAgo(iso)}
    </time>
  ) : (
    "—"
  )

// ------------------------------------------------------------------ the table

/**
 * One of the Stripe mirror's lists: search, a status filter, sorting and
 * pages on the server. `query` is always sent (a customer's page passes
 * `{ customerId }`); `prefix` keeps two lists on one page apart in the URL.
 */
function RecordTable<K extends RecordKind, T extends { id: string }, S extends string>({
  kind,
  noun,
  sorts,
  statuses,
  columns,
  query: fixed = {},
  prefix = "",
  searchPlaceholder,
}: {
  kind: K
  noun: string
  sorts: readonly S[]
  statuses?: Record<string, { label: string }>
  columns: Column<T, S>[]
  query?: Record<string, string>
  prefix?: string
  searchPlaceholder: string
}) {
  const list = useListParams<S, "status">({
    sorts,
    defaultSort: "createdAt" as S,
    defaultOrder: "desc",
    filters: statuses ? (["status"] as const) : [],
    prefix,
  })
  const { params } = list
  const query = useRecords(kind, { ...listQuery(params), ...fixed })
  const label = noun.charAt(0).toUpperCase() + noun.slice(1)
  return (
    <div className="flex flex-col gap-4">
      <TableToolbar>
        <TableSearch label={`Search ${noun}`} placeholder={searchPlaceholder} value={params.search} onSearch={list.setSearch} />
        {statuses ? (
          <TableFilter
            label="Filter by status"
            allLabel="Any status"
            value={params.filters.status}
            options={options(statuses)}
            onChange={(v) => list.setFilter("status", v)}
          />
        ) : null}
        {list.narrowed ? (
          <Button variant="ghost" onClick={list.clear}>
            Clear filters
          </Button>
        ) : null}
      </TableToolbar>
      {query.isError && !query.data ? (
        <SectionError title={`${label} couldn't be loaded`} error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <>
          <DataTable
            label={label}
            columns={columns}
            rows={query.data?.items as T[] | undefined}
            rowKey={(row) => row.id}
            sort={params.sort}
            order={params.order}
            onSort={list.toggleSort}
            loading={query.isPending}
            fetching={query.isFetching && !query.isRefetching}
            empty={
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">{list.narrowed ? <SearchXIcon /> : <WalletIcon />}</EmptyMedia>
                  <EmptyTitle>{list.narrowed ? `No ${noun} match` : `No ${noun} yet`}</EmptyTitle>
                  {list.narrowed ? null : <EmptyDescription>They appear here as Stripe reports them.</EmptyDescription>}
                </EmptyHeader>
                {list.narrowed ? (
                  <EmptyContent>
                    <Button variant="outline" onClick={list.clear}>
                      Clear filters
                    </Button>
                  </EmptyContent>
                ) : null}
              </Empty>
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

function RowMenu({ label, children }: { label: string; children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={label} />}>
        <MoreHorizontalIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A confirmation for something that can't be undone on Stripe. */
function Confirm({
  open,
  onClose,
  title,
  description,
  action,
  pending,
  disabled = false,
  onConfirm,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  description: ReactNode
  action: string
  pending: boolean
  disabled?: boolean
  onConfirm: () => void
  children?: ReactNode
}) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => (next ? null : onClose())}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={pending || disabled} onClick={onConfirm}>
            {pending ? <Spinner data-icon="inline-start" /> : null}
            {action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

const failed = (title: string, noun: string) => (error: unknown) =>
  toast.add({ title, description: describeAdminError(error, noun), type: "error" })

// ------------------------------------------------------------------- customers

export function CustomersTable({ prefix }: { prefix?: string }) {
  const columns: Column<Customer, "createdAt" | "email" | "name" | "balance">[] = [
    {
      id: "email",
      header: "Customer",
      sortKey: "email",
      cell: (c) => (
        <span className="flex flex-col">
          <Link to={`/admin/customers/${c.id}`} className={linkClass}>
            {c.email ?? c.id}
          </Link>
          <span className="text-xs text-muted-foreground">{c.name}</span>
        </span>
      ),
    },
    {
      id: "user",
      header: "virtman user",
      cell: (c) => (c.userId ? <Who userId={c.userId} userEmail={c.userEmail} email={null} /> : <span className="text-muted-foreground">Not linked</span>),
    },
    {
      id: "state",
      header: "State",
      cell: (c) => (
        <span className="flex flex-wrap gap-1.5">
          {c.deleted ? <ToneBadge tone="neutral">Deleted</ToneBadge> : c.delinquent ? <ToneBadge tone="warn">Delinquent</ToneBadge> : <ToneBadge tone="good">OK</ToneBadge>}
          {c.livemode ? null : <Badge variant="secondary">Test</Badge>}
        </span>
      ),
    },
    {
      id: "balance",
      header: "Balance",
      sortKey: "balance",
      className: "tabular-nums",
      cell: (c) => (c.balance && c.currency ? formatMoney(c.balance, c.currency) : "—"),
    },
    { id: "createdAt", header: "Created", sortKey: "createdAt", className: "whitespace-nowrap text-sm", cell: (c) => when(c.createdAt) },
  ]
  return (
    <RecordTable
      kind="customers"
      noun="customers"
      sorts={["createdAt", "email", "name", "balance"] as const}
      columns={columns}
      prefix={prefix}
      searchPlaceholder="Search email, name or cus_…"
    />
  )
}

// --------------------------------------------------------------- subscriptions

function SubscriptionMenu({ sub }: { sub: Subscription }) {
  const [confirm, setConfirm] = useState<"now" | "period_end" | null>(null)
  const cancel = useRecordAction<"subscriptions", { when: "now" | "period_end" }>("subscriptions", "cancel")
  const resume = useRecordAction("subscriptions", "resume")
  const refresh = useRecordAction("subscriptions", "refresh")
  const ended = sub.status === "canceled" || sub.status === "incomplete_expired"
  return (
    <>
      <RowMenu label={`Actions for ${sub.id}`}>
        <DropdownMenuGroup>
          <DropdownMenuItem
            onClick={() => refresh.mutate({ id: sub.id }, { onSuccess: () => toast.add({ title: "Read again from Stripe", type: "success" }), onError: failed("Couldn't refresh", "subscription") })}
          >
            <RefreshCwIcon />
            Refresh from Stripe
          </DropdownMenuItem>
          <DropdownMenuItem render={<a href={stripeUrl(`subscriptions/${sub.id}`, sub.livemode)} target="_blank" rel="noreferrer" />}>
            <ExternalLinkIcon />
            Open in Stripe
          </DropdownMenuItem>
        </DropdownMenuGroup>
        {ended ? null : (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {sub.cancelAtPeriodEnd ? (
                <DropdownMenuItem
                  onClick={() =>
                    resume.mutate({ id: sub.id }, { onSuccess: () => toast.add({ title: "Subscription resumed", type: "success" }), onError: failed("Couldn't resume", "subscription") })
                  }
                >
                  <PlayIcon />
                  Don't cancel
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onClick={() => setConfirm("period_end")}>
                  <BanIcon />
                  Cancel at period end…
                </DropdownMenuItem>
              )}
              <DropdownMenuItem variant="destructive" onClick={() => setConfirm("now")}>
                <XCircleIcon />
                Cancel now…
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        )}
      </RowMenu>
      <Confirm
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm === "now" ? "Cancel this subscription now?" : "Cancel at the end of the period?"}
        description={
          confirm === "now"
            ? `Billing stops now, and its machine${sub.orderHostname ? ` (${sub.orderHostname})` : ""} is suspended, then deleted after the grace period. There's no refund unless you make one.`
            : `It runs until ${sub.currentPeriodEnd ? formatDate(sub.currentPeriodEnd) : "the period ends"} and isn't renewed; then its machine is suspended and deleted after the grace period. You can undo this until then.`
        }
        action={confirm === "now" ? "Cancel now" : "Cancel at period end"}
        pending={cancel.isPending}
        onConfirm={() =>
          cancel.mutate(
            { id: sub.id, body: { when: confirm ?? "period_end" } },
            {
              onSuccess: () => {
                toast.add({ title: confirm === "now" ? "Subscription cancelled" : "Cancels at period end", type: "success" })
                setConfirm(null)
              },
              onError: failed("Couldn't cancel", "subscription"),
            }
          )
        }
      />
    </>
  )
}

export function SubscriptionsTable({ query, prefix }: { query?: Record<string, string>; prefix?: string }) {
  const columns: Column<Subscription, "createdAt" | "status" | "amount" | "currentPeriodEnd">[] = [
    {
      id: "what",
      header: "Subscription",
      cell: (s) => (
        <span className="flex flex-col">
          <span className="font-medium">
            {s.orderId ? (
              <Link to={`/admin/orders/${s.orderId}`} className={linkClass}>
                <span translate="no">{s.orderHostname ?? "Order"}</span>
              </Link>
            ) : (
              (s.description ?? s.lines.map((l) => l.productName).filter(Boolean).join(", ")) || "—"
            )}
          </span>
          <span className="font-mono text-xs text-muted-foreground">{s.id}</span>
        </span>
      ),
    },
    { id: "who", header: "Customer", cell: (s) => <Who userId={s.userId} userEmail={s.userEmail} email={s.customerEmail} /> },
    { id: "status", header: "Status", sortKey: "status", cell: (s) => <SubscriptionBadges sub={s} /> },
    {
      id: "amount",
      header: "Price",
      sortKey: "amount",
      className: "tabular-nums whitespace-nowrap",
      cell: (s) => `${formatMoney(s.amount, s.currency)}${s.interval ? ` / ${describeInterval(s.interval, s.intervalCount ?? 1)}` : ""}`,
    },
    {
      id: "currentPeriodEnd",
      header: "Renews / ends",
      sortKey: "currentPeriodEnd",
      className: "whitespace-nowrap text-sm",
      cell: (s) => (s.endedAt ? `Ended ${formatDate(s.endedAt)}` : s.currentPeriodEnd ? formatDate(s.currentPeriodEnd) : "—"),
    },
    { id: "actions", header: <span className="sr-only">Actions</span>, className: "w-10", cell: (s) => <SubscriptionMenu sub={s} /> },
  ]
  return (
    <RecordTable
      kind="subscriptions"
      noun="subscriptions"
      sorts={["createdAt", "status", "amount", "currentPeriodEnd"] as const}
      statuses={SUBSCRIPTION_STATUSES}
      columns={columns}
      query={query}
      prefix={prefix}
      searchPlaceholder="Search email or sub_…"
    />
  )
}

// -------------------------------------------------------------------- invoices

function InvoiceMenu({ invoice }: { invoice: Invoice }) {
  const [confirm, setConfirm] = useState(false)
  const voidIt = useRecordAction("invoices", "void")
  const refresh = useRecordAction("invoices", "refresh")
  const voidable = invoice.status === "open" || invoice.status === "uncollectible"
  return (
    <>
      <RowMenu label={`Actions for invoice ${invoice.number ?? invoice.id}`}>
        <DropdownMenuGroup>
          {invoice.hostedInvoiceUrl ? (
            <DropdownMenuItem render={<a href={invoice.hostedInvoiceUrl} target="_blank" rel="noreferrer" />}>
              <ExternalLinkIcon />
              Hosted invoice
            </DropdownMenuItem>
          ) : null}
          {invoice.invoicePdf ? (
            <DropdownMenuItem render={<a href={invoice.invoicePdf} target="_blank" rel="noreferrer" />}>
              <FileDownIcon />
              Download PDF
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem render={<a href={stripeUrl(`invoices/${invoice.id}`, invoice.livemode)} target="_blank" rel="noreferrer" />}>
            <ExternalLinkIcon />
            Open in Stripe
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => refresh.mutate({ id: invoice.id }, { onSuccess: () => toast.add({ title: "Read again from Stripe", type: "success" }), onError: failed("Couldn't refresh", "invoice") })}
          >
            <RefreshCwIcon />
            Refresh from Stripe
          </DropdownMenuItem>
        </DropdownMenuGroup>
        {voidable ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => setConfirm(true)}>
              <XCircleIcon />
              Void invoice…
            </DropdownMenuItem>
          </>
        ) : null}
      </RowMenu>
      <Confirm
        open={confirm}
        onClose={() => setConfirm(false)}
        title={`Void invoice ${invoice.number ?? invoice.id}?`}
        description={`${formatMoney(invoice.amountRemaining, invoice.currency)} is no longer owed, and Stripe stops trying to collect it. This can't be undone.`}
        action="Void invoice"
        pending={voidIt.isPending}
        onConfirm={() =>
          voidIt.mutate(
            { id: invoice.id },
            {
              onSuccess: () => {
                toast.add({ title: "Invoice voided", type: "success" })
                setConfirm(false)
              },
              onError: failed("Couldn't void the invoice", "invoice"),
            }
          )
        }
      />
    </>
  )
}

export function InvoicesTable({ query, prefix }: { query?: Record<string, string>; prefix?: string }) {
  const columns: Column<Invoice, "createdAt" | "status" | "total" | "number">[] = [
    {
      id: "number",
      header: "Invoice",
      sortKey: "number",
      cell: (i) => (
        <span className="flex flex-col">
          <span className="font-mono text-sm font-medium">{i.number ?? "Draft"}</span>
          <span className="text-xs text-muted-foreground">{i.billingReason?.replaceAll("_", " ") ?? ""}</span>
        </span>
      ),
    },
    { id: "who", header: "Customer", cell: (i) => <Who userId={i.userId} userEmail={i.userEmail} email={i.customerEmail} /> },
    { id: "status", header: "Status", sortKey: "status", cell: (i) => <StatusBadge statuses={INVOICE_STATUSES} status={i.status} /> },
    {
      id: "total",
      header: "Total",
      sortKey: "total",
      className: "tabular-nums whitespace-nowrap",
      cell: (i) => (
        <span className="flex flex-col">
          {formatMoney(i.total, i.currency)}
          {i.amountRemaining > 0 && i.status === "open" ? (
            <span className="text-xs text-muted-foreground">{formatMoney(i.amountRemaining, i.currency)} due</span>
          ) : null}
        </span>
      ),
    },
    { id: "createdAt", header: "Created", sortKey: "createdAt", className: "whitespace-nowrap text-sm", cell: (i) => when(i.createdAt) },
    { id: "actions", header: <span className="sr-only">Actions</span>, className: "w-10", cell: (i) => <InvoiceMenu invoice={i} /> },
  ]
  return (
    <RecordTable
      kind="invoices"
      noun="invoices"
      sorts={["createdAt", "status", "total", "number"] as const}
      statuses={INVOICE_STATUSES}
      columns={columns}
      query={query}
      prefix={prefix}
      searchPlaceholder="Search number, email or in_…"
    />
  )
}

// -------------------------------------------------------------------- payments

/** Refunds part or all of what's left; the server refuses more than that, and refunds a double click once. */
function RefundDialog({ payment, open, onClose }: { payment: Payment; open: boolean; onClose: () => void }) {
  const refund = useRecordAction<"payments", { amount?: number }>("payments", "refund")
  const left = payment.amount - payment.amountRefunded
  const [typed, setTyped] = useState("")
  const digits = new Intl.NumberFormat(undefined, { style: "currency", currency: payment.currency.toUpperCase() }).resolvedOptions().maximumFractionDigits ?? 2
  const minor = typed.trim() ? Math.round(Number(typed) * 10 ** digits) : left
  const invalid = !Number.isFinite(minor) || minor < 1 || minor > left
  return (
    <Confirm
      open={open}
      onClose={() => {
        setTyped("")
        onClose()
      }}
      title="Refund this payment?"
      description={`${formatMoney(left, payment.currency)} of ${formatMoney(payment.amount, payment.currency)} can still be refunded, to the card it came from. This doesn't cancel the subscription.`}
      action={invalid ? "Refund" : `Refund ${formatMoney(minor, payment.currency)}`}
      pending={refund.isPending}
      disabled={invalid}
      onConfirm={() =>
        refund.mutate(
          { id: payment.id, body: minor === left ? {} : { amount: minor } },
          {
            onSuccess: () => {
              toast.add({ title: "Refunded", description: `${formatMoney(minor, payment.currency)} is on its way back.`, type: "success" })
              setTyped("")
              onClose()
            },
            onError: failed("Couldn't refund", "payment"),
          }
        )
      }
    >
      <Field data-invalid={typed && invalid ? true : undefined}>
        <FieldLabel htmlFor={`refund-${payment.id}`}>Amount ({payment.currency.toUpperCase()})</FieldLabel>
        <Input
          id={`refund-${payment.id}`}
          inputMode="decimal"
          placeholder={(left / 10 ** digits).toFixed(digits)}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          aria-invalid={typed && invalid ? true : undefined}
        />
        <FieldDescription>Leave blank to refund everything that's left.</FieldDescription>
      </Field>
    </Confirm>
  )
}

function PaymentMenu({ payment }: { payment: Payment }) {
  const [refunding, setRefunding] = useState(false)
  const refresh = useRecordAction("payments", "refresh")
  const refundable = payment.status === "succeeded" && payment.amountRefunded < payment.amount
  return (
    <>
      <RowMenu label={`Actions for payment ${payment.id}`}>
        <DropdownMenuGroup>
          {payment.receiptUrl ? (
            <DropdownMenuItem render={<a href={payment.receiptUrl} target="_blank" rel="noreferrer" />}>
              <ExternalLinkIcon />
              Receipt
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem render={<a href={stripeUrl(`payments/${payment.paymentIntentId ?? payment.id}`, payment.livemode)} target="_blank" rel="noreferrer" />}>
            <ExternalLinkIcon />
            Open in Stripe
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => refresh.mutate({ id: payment.id }, { onSuccess: () => toast.add({ title: "Read again from Stripe", type: "success" }), onError: failed("Couldn't refresh", "payment") })}
          >
            <RefreshCwIcon />
            Refresh from Stripe
          </DropdownMenuItem>
        </DropdownMenuGroup>
        {refundable ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => setRefunding(true)}>
              <UndoIcon />
              Refund…
            </DropdownMenuItem>
          </>
        ) : null}
      </RowMenu>
      <RefundDialog payment={payment} open={refunding} onClose={() => setRefunding(false)} />
    </>
  )
}

export function PaymentsTable({ query, prefix }: { query?: Record<string, string>; prefix?: string }) {
  const columns: Column<Payment, "createdAt" | "status" | "amount">[] = [
    {
      id: "amount",
      header: "Amount",
      sortKey: "amount",
      className: "tabular-nums whitespace-nowrap",
      cell: (p) => (
        <span className="flex flex-col">
          <span className="font-medium">{formatMoney(p.amount, p.currency)}</span>
          {p.amountRefunded ? <span className="text-xs text-muted-foreground">{formatMoney(p.amountRefunded, p.currency)} refunded</span> : null}
        </span>
      ),
    },
    { id: "who", header: "Customer", cell: (p) => <Who userId={p.userId} userEmail={p.userEmail} email={p.customerEmail} /> },
    {
      id: "status",
      header: "Status",
      sortKey: "status",
      cell: (p) => (
        <span className="flex flex-col gap-1">
          <PaymentBadge payment={p} />
          {p.failureMessage ? <span className="text-xs text-destructive">{p.failureMessage}</span> : null}
        </span>
      ),
    },
    {
      id: "method",
      header: "Method",
      className: "text-sm whitespace-nowrap",
      cell: (p) => (p.methodBrand ? `${p.methodBrand}${p.methodLast4 ? ` ···· ${p.methodLast4}` : ""}` : "—"),
    },
    { id: "createdAt", header: "Date", sortKey: "createdAt", className: "whitespace-nowrap text-sm", cell: (p) => when(p.createdAt) },
    { id: "actions", header: <span className="sr-only">Actions</span>, className: "w-10", cell: (p) => <PaymentMenu payment={p} /> },
  ]
  return (
    <RecordTable
      kind="payments"
      noun="payments"
      sorts={["createdAt", "status", "amount"] as const}
      statuses={PAYMENT_STATUSES}
      columns={columns}
      query={query}
      prefix={prefix}
      searchPlaceholder="Search email, last 4 or ch_…"
    />
  )
}

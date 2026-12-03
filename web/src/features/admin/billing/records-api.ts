import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { orderKeys } from "@/features/orders/api"
import { adminOrderScope } from "@/features/orders/scope"
import type { Order } from "@/features/orders/types"
import { api, queryString } from "@/lib/api"
import type { Page } from "@/lib/list-params"

type Query = Record<string, string | number | undefined>

const BASE = "/admin/billing"

// --------------------------------------------------------------- the mirror's rows
// src/billing/records/billing-records.service.ts and the entities it extends.

export interface AdminOrder extends Order {
  userId: string | null
  userEmail: string | null
  customerId: string | null
  checkoutSessionId: string | null
  subscriptionId: string | null
  hostId: string | null
  hostName: string | null
  vmName: string | null
  error: string | null
  attempts: number
}

export interface Customer {
  id: string
  userId: string | null
  userEmail: string | null
  email: string | null
  name: string | null
  currency: string | null
  balance: number
  delinquent: boolean
  deleted: boolean
  livemode: boolean
  createdAt: string
  syncedAt: string
}

export interface Subscription {
  id: string
  customerId: string
  customerEmail: string | null
  userId: string | null
  userEmail: string | null
  orderId: string | null
  orderHostname: string | null
  status: string
  description: string | null
  currency: string
  amount: number
  interval: string | null
  intervalCount: number | null
  lines: { itemId: string; priceId: string; productId: string; productName: string | null; quantity: number; unitAmount: number | null }[]
  currentPeriodStart: string | null
  currentPeriodEnd: string | null
  cancelAtPeriodEnd: boolean
  cancelAt: string | null
  canceledAt: string | null
  endedAt: string | null
  latestInvoiceId: string | null
  livemode: boolean
  createdAt: string
  syncedAt: string
}

export interface Invoice {
  id: string
  customerId: string | null
  userId: string | null
  userEmail: string | null
  subscriptionId: string | null
  number: string | null
  status: string | null
  billingReason: string | null
  currency: string
  total: number
  amountDue: number
  amountPaid: number
  amountRemaining: number
  customerEmail: string | null
  hostedInvoiceUrl: string | null
  invoicePdf: string | null
  periodStart: string | null
  periodEnd: string | null
  dueDate: string | null
  paidAt: string | null
  livemode: boolean
  createdAt: string
  syncedAt: string
}

export interface Payment {
  id: string
  customerId: string | null
  customerEmail: string | null
  userId: string | null
  userEmail: string | null
  invoiceId: string | null
  paymentIntentId: string | null
  status: string
  amount: number
  amountRefunded: number
  refunded: boolean
  currency: string
  description: string | null
  methodBrand: string | null
  methodLast4: string | null
  failureMessage: string | null
  receiptUrl: string | null
  livemode: boolean
  createdAt: string
  syncedAt: string
}

export interface SyncStatus {
  configured: boolean
  lastEventId: string | null
  eventsSyncedAt: string | null
  reconciledAt: string | null
  ok: boolean | null
  error: string | null
  currency: string
  intervalSeconds: number
  reconcileMinutes: number
  terminateAfterDays: number
}

export interface BillingLogEntry {
  id: string
  event: string
  subjectType: string
  subjectId: string | null
  userId: string | null
  actorId: string | null
  actorEmail: string | null
  via: string
  details: Record<string, unknown> | null
  ip: string | null
  createdAt: string
}

/** Each record kind: its API path, its query keys, and what its one-row responses wrap it in. */
const RECORDS = {
  customers: { one: "customer" },
  subscriptions: { one: "subscription" },
  invoices: { one: "invoice" },
  payments: { one: "payment" },
} as const
export type RecordKind = keyof typeof RECORDS
interface RecordOf {
  customers: Customer
  subscriptions: Subscription
  invoices: Invoice
  payments: Payment
}

export const billingKeys = {
  all: ["admin", "billing"] as const,
  list: (kind: RecordKind, query: Query) => ["admin", "billing", kind, "list", query] as const,
  one: (kind: RecordKind, id: string) => ["admin", "billing", kind, "detail", id] as const,
  sync: ["admin", "billing", "sync"] as const,
  log: (type: string, id: string, query: Query) => ["admin", "billing", "log", type, id, query] as const,
}

/** After anything changes on Stripe: every billing list and the orders. */
export function useInvalidateBilling() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: billingKeys.all })
    void queryClient.invalidateQueries({ queryKey: adminOrderScope.key })
  }
}

export function useRecords<K extends RecordKind>(kind: K, query: Query) {
  return useQuery({
    queryKey: billingKeys.list(kind, query),
    queryFn: () => api<Page<RecordOf[K]>>(`${BASE}/${kind}${queryString(query)}`),
    placeholderData: keepPreviousData,
  })
}

export function useRecord<K extends RecordKind>(kind: K, id: string) {
  return useQuery({
    queryKey: billingKeys.one(kind, id),
    queryFn: async () => {
      const body = await api<Record<string, RecordOf[K]>>(`${BASE}/${kind}/${encodeURIComponent(id)}`)
      return body[RECORDS[kind].one]
    },
    enabled: !!id,
  })
}

/** An action on one record (refresh, cancel, refund…): Stripe's answer replaces the cached lists. */
export function useRecordAction<K extends RecordKind, B extends Record<string, unknown> | void = void>(kind: K, action: string) {
  const invalidate = useInvalidateBilling()
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body?: B }) =>
      api<Record<string, RecordOf[K]>>(`${BASE}/${kind}/${encodeURIComponent(id)}/${action}`, {
        method: "POST",
        body: body ? { ...body } : undefined,
      }),
    onSettled: () => invalidate(),
  })
}

// ------------------------------------------------------------------------ sync

export function useSyncStatus() {
  return useQuery({
    queryKey: billingKeys.sync,
    queryFn: () => api<SyncStatus>(`${BASE}/sync`),
    refetchInterval: 30_000,
  })
}

export function useSyncNow() {
  const invalidate = useInvalidateBilling()
  return useMutation({
    mutationFn: () =>
      api<{ counts: Record<string, number>; lifecycle: unknown; status: SyncStatus }>(`${BASE}/sync`, { method: "POST" }),
    onSettled: () => invalidate(),
  })
}

export function useBillingLog(subjectType: string, subjectId: string, query: Query) {
  return useQuery({
    queryKey: billingKeys.log(subjectType, subjectId, query),
    queryFn: () => api<Page<BillingLogEntry>>(`${BASE}/log${queryString({ subjectType, subjectId, ...query })}`),
    placeholderData: keepPreviousData,
  })
}

// ---------------------------------------------------------------------- orders

/** Puts a failed order back in the provisioning queue. */
export function useRetryOrder(id: string) {
  const queryClient = useQueryClient()
  const invalidate = useInvalidateBilling()
  return useMutation({
    mutationFn: () => api<{ retried: boolean; order: AdminOrder }>(`${BASE}/orders/${encodeURIComponent(id)}/retry`, { method: "POST" }),
    onSuccess: ({ order }) => queryClient.setQueryData(orderKeys.detail(adminOrderScope, id), order),
    onSettled: () => invalidate(),
  })
}

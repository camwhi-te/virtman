import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { api, queryString } from "@/lib/api"
import type { Page } from "@/lib/list-params"
import type { OrderScope } from "./scope"
import { SETTLING, type Order } from "./types"

type Query = Record<string, string | number | undefined>

export const orderKeys = {
  list: (scope: OrderScope, query: Query) => [...scope.key, "list", query] as const,
  detail: (scope: OrderScope, id: string) => [...scope.key, "detail", id] as const,
}

const orderUrl = (scope: OrderScope, id: string) => `${scope.api}/${encodeURIComponent(id)}`

export function useOrders<T extends Order = Order>(scope: OrderScope, query: Query) {
  return useQuery({
    queryKey: orderKeys.list(scope, query),
    queryFn: () => api<Page<T>>(`${scope.api}${queryString(query)}`),
    placeholderData: keepPreviousData,
    // Orders being paid for or set up move on by themselves.
    refetchInterval: (q) => (q.state.data?.items.some((o) => SETTLING.includes(o.status)) ? 5_000 : false),
  })
}

/**
 * One order. While it's waiting for payment or being set up it's fetched
 * every few seconds: in the client area each fetch also asks Stripe whether
 * it was paid, so the machine starts as soon as the customer is back.
 */
export function useOrder<T extends Order = Order>(scope: OrderScope, id: string) {
  return useQuery({
    queryKey: orderKeys.detail(scope, id),
    queryFn: async () => (await api<{ order: T }>(orderUrl(scope, id))).order,
    refetchInterval: (q) => (q.state.data && SETTLING.includes(q.state.data.status) ? 3_000 : false),
  })
}

export function useInvalidateOrders(scope: OrderScope) {
  const queryClient = useQueryClient()
  return () => void queryClient.invalidateQueries({ queryKey: scope.key })
}

/** Gives up on an order that hasn't been paid (its checkout is expired on Stripe). */
export function useCancelOrder<T extends Order = Order>(scope: OrderScope, id: string) {
  const queryClient = useQueryClient()
  const invalidate = useInvalidateOrders(scope)
  return useMutation({
    mutationFn: () => api<{ order: T }>(`${orderUrl(scope, id)}/cancel`, { method: "POST" }),
    onSuccess: ({ order }) => queryClient.setQueryData(orderKeys.detail(scope, id), order),
    onSettled: () => invalidate(),
  })
}

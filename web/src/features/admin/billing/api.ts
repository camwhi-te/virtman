import { useMutation } from "@tanstack/react-query"

import { api } from "@/lib/api"

/** POST /api/admin/billing/stripe/test (src/billing/stripe.service.ts). */
export interface StripeConnectionResult {
  configured: boolean
  ok: boolean
  mode: "test" | "live" | null
  accountId: string | null
  accountName: string | null
  latencyMs: number | null
  error: string | null
  checkedAt: string
}

export function useTestStripe() {
  return useMutation({
    mutationFn: () =>
      api<StripeConnectionResult>("/admin/billing/stripe/test", { method: "POST" }),
  })
}

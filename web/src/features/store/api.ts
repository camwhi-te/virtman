import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api"
import type { Order } from "@/features/orders/types"

/** One way to pay for a product (src/billing/catalog/catalog.service.ts StoreProduct). */
export interface StorePrice {
  id: string
  unitAmount: number
  currency: string
  interval: string
  intervalCount: number
}

export type AddonResource = "ipv4" | "disk" | "memory" | "cores"

export interface StoreProduct {
  id: string
  kind: "package" | "addon"
  name: string
  description: string | null
  cores: number | null
  memoryMib: number | null
  diskGib: number | null
  ipv4: number | null
  resource: AddonResource | null
  unitSize: number | null
  maxQuantity: number | null
  prices: StorePrice[]
}

export interface StoreImage {
  id: string
  name: string
  family: string | null
}

export interface StoreCatalog {
  currency: string
  packages: StoreProduct[]
  addons: StoreProduct[]
  images: StoreImage[]
}

export interface NewOrder {
  priceId: string
  imageId: string
  hostname: string
  addons: { productId: string; quantity: number }[]
  sshKeys: string | null
  password: string | null
}

export function useStoreCatalog() {
  return useQuery({
    queryKey: ["store", "catalog"],
    queryFn: () => api<StoreCatalog>("/store/catalog"),
  })
}

/** Records the order and answers with Stripe Checkout's URL to send the customer to. */
export function useCreateOrder() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: NewOrder) => api<{ order: Order; checkoutUrl: string }>("/orders", { method: "POST", body: { ...body } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["orders"] }),
  })
}

/** A one-time link into Stripe's Customer Portal: invoices, payments, cards, cancelling. */
export function useBillingPortal() {
  return useMutation({
    mutationFn: () => api<{ url: string }>("/billing/portal", { method: "POST" }),
    onSuccess: ({ url }) => window.location.assign(url),
  })
}

/** Where an order is (src/billing/orders/billing-order.entity.ts). */
export type OrderStatus =
  | "checkout"
  | "expired"
  | "paid"
  | "provisioning"
  | "active"
  | "failed"
  | "suspended"
  | "terminated"
  | "cancelled"

export const ORDER_STATUSES: { value: OrderStatus; label: string }[] = [
  { value: "checkout", label: "Awaiting payment" },
  { value: "paid", label: "Paid" },
  { value: "provisioning", label: "Setting up" },
  { value: "active", label: "Active" },
  { value: "failed", label: "Failed" },
  { value: "suspended", label: "Suspended" },
  { value: "terminated", label: "Deleted" },
  { value: "cancelled", label: "Cancelled" },
  { value: "expired", label: "Not paid" },
]

export interface OrderSpec {
  cores: number
  memoryMib: number
  diskGib: number
  ipv4: number
}

/**
 * An order as both areas see it (OwnedOrderView in
 * src/billing/orders/orders.service.ts): no hosts, Stripe ids or errors.
 * The admin area's AdminOrder adds those.
 */
export interface Order {
  id: string
  status: OrderStatus
  packageId: string
  packageName: string
  imageName: string
  hostname: string
  spec: OrderSpec
  addons: { productId: string; name: string; quantity: number }[]
  amount: number
  currency: string
  interval: string
  intervalCount: number
  addresses: string[]
  vmId: string | null
  checkoutUrl: string | null
  subscription: { status: string; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean } | null
  paidAt: string | null
  provisionedAt: string | null
  suspendedAt: string | null
  terminateAfter: string | null
  terminatedAt: string | null
  createdAt: string
  updatedAt: string
}

/** Statuses that change on their own soon: pages poll while an order is in one. */
export const SETTLING: OrderStatus[] = ["checkout", "paid", "provisioning"]

export const ORDER_BASE_SORTS = ["createdAt", "status", "hostname", "amount"] as const

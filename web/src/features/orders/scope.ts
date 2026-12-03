/**
 * Where an order component is used: the admin area (every order,
 * /api/admin/billing/orders) or the client area (the user's own, /api/orders).
 * Shared order components take a scope instead of hard-coding either area;
 * what only admins can do (retry, customer, host, errors) is passed in.
 */
export interface OrderScope {
  /** The API path of the order list; an order is `${api}/${id}`. */
  api: string
  /** The root of this area's order query keys. */
  key: readonly string[]
  noun: string
  listPath: string
  orderPath: (id: string) => string
  /** One of the area's machines, for the order's VM. */
  vmPath: (id: string) => string
  forbidden: string
}

export const adminOrderScope: OrderScope = {
  api: "/admin/billing/orders",
  key: ["admin", "orders"],
  noun: "Orders",
  listPath: "/admin/orders",
  orderPath: (id) => `/admin/orders/${id}`,
  vmPath: (id) => `/admin/vms/${id}`,
  forbidden: "You no longer have admin access.",
}

export const clientOrderScope: OrderScope = {
  api: "/orders",
  key: ["orders"],
  noun: "Orders",
  listPath: "/billing",
  orderPath: (id) => `/orders/${id}`,
  vmPath: (id) => `/machines/${id}`,
  forbidden: "You can't see this order.",
}

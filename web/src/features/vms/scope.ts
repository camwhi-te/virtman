/**
 * Where a VM component is used: the admin area (every VM, /api/admin/vms) or
 * the client area (the signed-in user's own VMs, /api/vms). Shared VM
 * components take a scope instead of hard-coding either area, so each piece
 * of VM UI is written once. What only one area can do (editing, deleting,
 * owners, hosts) stays in that area's feature folder and is passed in as
 * columns, menu items, cards or tabs.
 */
export interface VmScope {
  /** The API path of the VM list; a VM is `${api}/${id}`. */
  api: string
  /** The root of this area's VM query keys: everything under it is refetched after a change. */
  key: readonly string[]
  /** What the area calls VMs, for links and titles. */
  noun: string
  /** The list page, and one VM's page. */
  listPath: string
  vmPath: (id: string) => string
  /** What a 403 means here. */
  forbidden: string
}

export const adminVmScope: VmScope = {
  api: "/admin/vms",
  key: ["admin", "vms"],
  noun: "VMs",
  listPath: "/admin/vms",
  vmPath: (id) => `/admin/vms/${id}`,
  forbidden: "You no longer have admin access.",
}

export const clientVmScope: VmScope = {
  api: "/vms",
  key: ["vms"],
  noun: "Machines",
  listPath: "/",
  vmPath: (id) => `/machines/${id}`,
  forbidden: "You can't manage this machine any more.",
}

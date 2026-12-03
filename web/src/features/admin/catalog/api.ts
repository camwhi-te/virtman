import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { api, queryString } from "@/lib/api"

// Mirrors src/billing/catalog/*.entity.ts, catalog.service.ts (ProductView) and os-images.service.ts (ImageView).

export type ProductKind = "package" | "addon"

export const INTERVALS = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "year", label: "Year" },
] as const
export type Interval = (typeof INTERVALS)[number]["value"]

export const ADDON_RESOURCES = [
  { value: "ipv4", label: "IPv4 addresses", unit: "addresses" },
  { value: "disk", label: "Disk", unit: "GiB" },
  { value: "memory", label: "Memory", unit: "MiB" },
  { value: "cores", label: "CPU cores", unit: "cores" },
] as const
export type AddonResource = (typeof ADDON_RESOURCES)[number]["value"]

export const OS_FAMILIES = [
  { value: "debian", label: "Debian" },
  { value: "ubuntu", label: "Ubuntu" },
  { value: "rocky", label: "Rocky Linux" },
  { value: "alma", label: "AlmaLinux" },
  { value: "centos", label: "CentOS" },
  { value: "fedora", label: "Fedora" },
  { value: "arch", label: "Arch Linux" },
  { value: "windows", label: "Windows" },
  { value: "other", label: "Other" },
] as const
export type OsFamily = (typeof OS_FAMILIES)[number]["value"]

export interface Price {
  id: string
  /** In the currency's smallest unit. */
  unitAmount: number
  currency: string
  interval: Interval
  intervalCount: number
  active: boolean
  createdAt: string
}

export interface Product {
  id: string
  kind: ProductKind
  name: string
  description: string | null
  active: boolean
  sortOrder: number
  cores: number | null
  memoryMib: number | null
  diskGib: number | null
  ipv4: number | null
  resource: AddonResource | null
  unitSize: number | null
  maxQuantity: number | null
  livemode: boolean
  createdAt: string
  updatedAt: string
  prices: Price[]
}

export interface NewPrice {
  unitAmount: number
  interval: Interval
  intervalCount: number
}

export interface PackageInput {
  name: string
  description: string | null
  cores: number
  memoryMib: number
  diskGib: number
  ipv4: number
  active: boolean
  sortOrder: number
}

export interface AddonInput {
  name: string
  description: string | null
  resource: AddonResource
  unitSize: number
  maxQuantity: number
  active: boolean
  sortOrder: number
}

/** PATCH: any of a product's own fields (not an add-on's resource). */
export type ProductChanges = Partial<Omit<PackageInput & AddonInput, "resource">>

export interface ImageTemplate {
  hostId: string
  hostName: string
  vmid: number
  storage: string | null
  /** Null when the template is gone from the host. */
  templateName: string | null
}

export interface OsImage {
  id: string
  name: string
  family: OsFamily
  defaultUser: string
  active: boolean
  sortOrder: number
  templates: ImageTemplate[]
  createdAt: string
  updatedAt: string
}

export interface ImageInput {
  name: string
  family: OsFamily
  defaultUser: string
  active: boolean
  sortOrder: number
  templates: { hostId: string; vmid: number; storage: string | null }[]
}

export const catalogKeys = {
  all: ["admin", "catalog"] as const,
  products: (kind: ProductKind) => ["admin", "catalog", "products", kind] as const,
  images: ["admin", "catalog", "images"] as const,
}

const productUrl = (id: string) => `/admin/billing/products/${encodeURIComponent(id)}`
const imageUrl = (id: string) => `/admin/billing/images/${encodeURIComponent(id)}`

export function useProducts(kind: ProductKind) {
  return useQuery({
    queryKey: catalogKeys.products(kind),
    queryFn: () => api<{ currency: string; products: Product[] }>(`/admin/billing/products${queryString({ kind })}`),
  })
}

function useInvalidateCatalog() {
  const queryClient = useQueryClient()
  // The store's catalog changes with it.
  return () => {
    void queryClient.invalidateQueries({ queryKey: catalogKeys.all })
    void queryClient.invalidateQueries({ queryKey: ["store", "catalog"] })
  }
}

type ProductResult = { product: Product }

export function useCreatePackage() {
  const invalidate = useInvalidateCatalog()
  return useMutation({
    mutationFn: (body: PackageInput & { prices: NewPrice[] }) =>
      api<ProductResult>("/admin/billing/packages", { method: "POST", body: { ...body } }),
    onSuccess: invalidate,
  })
}

export function useCreateAddon() {
  const invalidate = useInvalidateCatalog()
  return useMutation({
    mutationFn: (body: AddonInput & { prices: NewPrice[] }) =>
      api<ProductResult>("/admin/billing/addons", { method: "POST", body: { ...body } }),
    onSuccess: invalidate,
  })
}

export function useUpdateProduct(id: string) {
  const invalidate = useInvalidateCatalog()
  return useMutation({
    mutationFn: (changes: ProductChanges) => api<ProductResult>(productUrl(id), { method: "PATCH", body: { ...changes } }),
    onSuccess: invalidate,
  })
}

/** Reads the product and its prices from Stripe again. */
export function useRefreshProduct() {
  const invalidate = useInvalidateCatalog()
  return useMutation({
    mutationFn: (id: string) => api<ProductResult>(`${productUrl(id)}/refresh`, { method: "POST" }),
    onSuccess: invalidate,
  })
}

export function useAddPrice(productId: string) {
  const invalidate = useInvalidateCatalog()
  return useMutation({
    mutationFn: (price: NewPrice) => api<ProductResult>(`${productUrl(productId)}/prices`, { method: "POST", body: { ...price } }),
    onSuccess: invalidate,
  })
}

/** Archives (`active: false`) or brings back a price. */
export function useSetPriceActive(productId: string) {
  const invalidate = useInvalidateCatalog()
  return useMutation({
    mutationFn: ({ priceId, active }: { priceId: string; active: boolean }) =>
      api<ProductResult>(`${productUrl(productId)}/prices/${encodeURIComponent(priceId)}`, { method: "PATCH", body: { active } }),
    onSuccess: invalidate,
  })
}

export function useImages() {
  return useQuery({
    queryKey: catalogKeys.images,
    queryFn: async () => (await api<{ images: OsImage[] }>("/admin/billing/images")).images,
  })
}

export function useCreateImage() {
  const invalidate = useInvalidateCatalog()
  return useMutation({
    mutationFn: (body: ImageInput) => api<{ image: OsImage }>("/admin/billing/images", { method: "POST", body: { ...body } }),
    onSuccess: invalidate,
  })
}

export function useUpdateImage(id: string) {
  const invalidate = useInvalidateCatalog()
  return useMutation({
    mutationFn: (body: Partial<ImageInput>) => api<{ image: OsImage }>(imageUrl(id), { method: "PATCH", body: { ...body } }),
    onSuccess: invalidate,
  })
}

export function useDeleteImage() {
  const invalidate = useInvalidateCatalog()
  return useMutation({
    mutationFn: (id: string) => api(imageUrl(id), { method: "DELETE" }),
    onSuccess: invalidate,
  })
}

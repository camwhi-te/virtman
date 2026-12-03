import { ArchiveIcon, ArchiveRestoreIcon, EllipsisIcon, PackageIcon, PencilIcon, PlusIcon, RefreshCwIcon, TagIcon } from "lucide-react"
import { useState } from "react"

import { DataTable, type Column } from "@/components/data-table/data-table"
import { SectionError } from "@/components/feedback/section-error"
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
import { toast } from "@/components/ui/toast"
import { formatPrice } from "@/features/billing/format"
import { formatMib } from "@/features/vms/vm-badges"
import { describeAdminError } from "../describe-error"
import { ADDON_RESOURCES, useProducts, useRefreshProduct, useUpdateProduct, type Product, type ProductKind } from "./api"
import { PricesDialog } from "./prices-dialog"
import { ProductDialog } from "./product-dialog"

/** What one unit of an add-on adds: "10 GiB disk", "1 IPv4 address". */
function describeUnit(p: Product): string {
  const n = p.unitSize ?? 1
  switch (p.resource) {
    case "ipv4":
      return `${n} IPv4 address${n === 1 ? "" : "es"}`
    case "disk":
      return `${n} GiB disk`
    case "memory":
      return `${formatMib(n)} memory`
    case "cores":
      return `${n} vCPU`
    default:
      return "—"
  }
}

/**
 * Packages or add-ons, archived ones too, with their prices on sale. Each
 * row's menu edits it, manages its prices, re-reads it from Stripe, or
 * archives it.
 */
export function ProductsTable({ kind }: { kind: ProductKind }) {
  const query = useProducts(kind)
  const [creating, setCreating] = useState(false)
  const currency = query.data?.currency ?? "gbp"
  const noun = kind === "package" ? "package" : "add-on"

  const columns: Column<Product>[] = [
    {
      id: "name",
      header: "Name",
      cell: (p) => (
        <span className="flex flex-col">
          <span className="flex items-center gap-2 font-medium">
            {p.name}
            {p.active ? null : <Badge variant="secondary">Archived</Badge>}
          </span>
          <span className="font-mono text-xs text-muted-foreground" translate="no">
            {p.id}
          </span>
        </span>
      ),
    },
    kind === "package"
      ? {
          id: "spec",
          header: "Spec",
          className: "tabular-nums text-sm whitespace-nowrap",
          cell: (p) => `${p.cores} vCPU · ${formatMib(p.memoryMib ?? 0)} · ${p.diskGib} GiB · ${p.ipv4} IPv4`,
        }
      : {
          id: "unit",
          header: "Each unit",
          className: "text-sm",
          cell: (p) => (
            <span className="flex flex-col">
              {describeUnit(p)}
              <span className="text-xs text-muted-foreground">
                {ADDON_RESOURCES.find((r) => r.value === p.resource)?.label} · up to {p.maxQuantity}
              </span>
            </span>
          ),
        },
    {
      id: "prices",
      header: "Prices",
      className: "tabular-nums text-sm",
      cell: (p) => {
        const onSale = p.prices.filter((x) => x.active)
        return onSale.length ? (
          <ul className="flex flex-col">
            {onSale.map((x) => (
              <li key={x.id} className="whitespace-nowrap">
                {formatPrice(x.unitAmount, x.currency, x.interval, x.intervalCount)}
              </li>
            ))}
          </ul>
        ) : (
          <span className="text-muted-foreground">None on sale</span>
        )
      },
    },
    { id: "order", header: "Position", className: "tabular-nums text-sm", cell: (p) => p.sortOrder },
    { id: "actions", header: <span className="sr-only">Actions</span>, className: "w-0", cell: (p) => <ProductActions product={p} currency={currency} /> },
  ]

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-muted-foreground">
          {kind === "package"
            ? "Machine sizes the store sells. Each is a Stripe product; its specs travel in the product's metadata."
            : "Extra IPv4 addresses, disk, memory or cores bought with a package, on the same billing period."}
        </p>
        <Button onClick={() => setCreating(true)} disabled={!query.data}>
          <PlusIcon data-icon="inline-start" />
          {`New ${noun}`}
        </Button>
      </div>
      {query.isError ? (
        <SectionError title={`The ${noun}s couldn't be loaded`} error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <DataTable
          label={kind === "package" ? "Packages" : "Add-ons"}
          columns={columns}
          rows={query.data?.products}
          rowKey={(p) => p.id}
          loading={query.isPending}
          empty={
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">{kind === "package" ? <PackageIcon /> : <TagIcon />}</EmptyMedia>
                <EmptyTitle>{`No ${noun}s yet`}</EmptyTitle>
                <EmptyDescription>
                  {kind === "package" ? "Create one to open the store." : "Add-ons are optional; packages sell without them."}
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="outline" onClick={() => setCreating(true)}>
                  {`New ${noun}`}
                </Button>
              </EmptyContent>
            </Empty>
          }
        />
      )}
      <ProductDialog kind={kind} currency={currency} open={creating} onClose={() => setCreating(false)} />
    </div>
  )
}

function ProductActions({ product, currency }: { product: Product; currency: string }) {
  const [open, setOpen] = useState<"edit" | "prices" | null>(null)
  const update = useUpdateProduct(product.id)
  const refresh = useRefreshProduct()

  const setActive = (active: boolean) =>
    update.mutate(
      { active },
      {
        onSuccess: () => toast.add({ title: active ? "Back on sale" : "Archived", description: product.name, type: "success" }),
        onError: (error) => toast.add({ title: "Couldn't change it", description: describeAdminError(error, "product"), type: "error" }),
      }
    )
  const reread = () =>
    refresh.mutate(product.id, {
      onSuccess: () => toast.add({ title: "Read from Stripe", description: product.name, type: "success" }),
      onError: (error) => toast.add({ title: "Couldn't read it from Stripe", description: describeAdminError(error, "product"), type: "error" }),
    })

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${product.name}`} />}>
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => setOpen("edit")}>
              <PencilIcon />
              Edit…
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setOpen("prices")}>
              <TagIcon />
              Prices…
            </DropdownMenuItem>
            <DropdownMenuItem onClick={reread} disabled={refresh.isPending}>
              <RefreshCwIcon />
              Read from Stripe
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            {product.active ? (
              <DropdownMenuItem onClick={() => setActive(false)} disabled={update.isPending}>
                <ArchiveIcon />
                Archive
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onClick={() => setActive(true)} disabled={update.isPending}>
                <ArchiveRestoreIcon />
                Put back on sale
              </DropdownMenuItem>
            )}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <ProductDialog kind={product.kind} product={product} currency={currency} open={open === "edit"} onClose={() => setOpen(null)} />
      <PricesDialog product={product} currency={currency} open={open === "prices"} onClose={() => setOpen(null)} />
    </>
  )
}

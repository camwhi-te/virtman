import { useState, type FormEvent } from "react"

import { SelectField } from "@/components/form/choice-fields"
import { TextField } from "@/components/form/form-field"
import { SubmitButton } from "@/components/form/submit-button"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FieldLegend, FieldSet } from "@/components/ui/field"
import { toast } from "@/components/ui/toast"
import { formatPrice, parseMoney, periodLabel } from "@/features/billing/format"
import { formatDate } from "@/lib/format"
import { describeAdminError } from "../describe-error"
import { INTERVALS, useAddPrice, useSetPriceActive, type Interval, type Product } from "./api"

/**
 * A product's prices: one per billing period it's sold on. Stripe can't
 * change a price's amount, so a new amount is a new price and the old one is
 * archived; subscriptions already on it keep paying it.
 */
export function PricesDialog({
  product,
  currency,
  open,
  onClose,
}: {
  product: Product
  currency: string
  open: boolean
  onClose: () => void
}) {
  const setActive = useSetPriceActive(product.id)
  const prices = [...product.prices].sort((a, b) => Number(b.active) - Number(a.active) || a.createdAt.localeCompare(b.createdAt))

  const toggle = (priceId: string, active: boolean) =>
    setActive.mutate(
      { priceId, active },
      {
        onSuccess: () => toast.add({ title: active ? "Price back on sale" : "Price archived", type: "success" }),
        onError: (error) => toast.add({ title: "Couldn't change the price", description: describeAdminError(error, "price"), type: "error" }),
      }
    )

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Prices of {product.name}</DialogTitle>
          <DialogDescription>
            To change an amount, add the new price and archive the old one. Subscriptions keep the price they were sold on.
          </DialogDescription>
        </DialogHeader>
        <ul className="divide-y rounded-lg border">
          {prices.map((price) => (
            <li key={price.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
              <div className="flex min-w-0 flex-col">
                <span className="flex items-center gap-2 font-medium tabular-nums">
                  {formatPrice(price.unitAmount, price.currency, price.interval, price.intervalCount)}
                  {price.active ? null : <Badge variant="secondary">Archived</Badge>}
                </span>
                <span className="truncate font-mono text-xs text-muted-foreground" translate="no">
                  {price.id} · {formatDate(price.createdAt)}
                </span>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={setActive.isPending && setActive.variables?.priceId === price.id}
                onClick={() => toggle(price.id, !price.active)}
              >
                {price.active ? "Archive" : "Put back on sale"}
              </Button>
            </li>
          ))}
          {prices.length ? null : <li className="px-3 py-2.5 text-sm text-muted-foreground">No prices yet.</li>}
        </ul>
        {open ? <AddPriceForm product={product} currency={currency} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function AddPriceForm({ product, currency }: { product: Product; currency: string }) {
  const add = useAddPrice(product.id)
  const [period, setPeriod] = useState<Interval>("month")
  const [errors, setErrors] = useState<{ amount?: string; intervalCount?: string }>({})

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const unitAmount = parseMoney(String(data.get("amount") ?? ""), currency)
    const countText = String(data.get("intervalCount") ?? "").trim()
    const intervalCount = /^\d+$/.test(countText) ? Number(countText) : NaN
    const next: typeof errors = {}
    if (unitAmount === null) next.amount = `An amount in ${currency.toUpperCase()}, like 7.50.`
    if (!(intervalCount >= 1 && intervalCount <= 36)) next.intervalCount = "From 1 to 36."
    else if (period === "year" && intervalCount > 3) next.intervalCount = "Stripe bills at most every 3 years."
    setErrors(next)
    if (unitAmount === null || next.intervalCount) return
    add.mutate(
      { unitAmount, interval: period, intervalCount },
      {
        onSuccess: () => {
          toast.add({ title: "Price added", description: `${periodLabel(period, intervalCount)} for ${product.name}`, type: "success" })
          form.reset()
        },
        onError: (error) => toast.add({ title: "Couldn't add the price", description: describeAdminError(error, "product"), type: "error" }),
      }
    )
  }

  return (
    <form noValidate onSubmit={submit}>
      <FieldSet>
        <FieldLegend variant="label">Add a price</FieldLegend>
        <div className="grid items-start gap-4 sm:grid-cols-[1fr_5rem_8rem_auto]">
          <TextField name="amount" label={`Amount (${currency.toUpperCase()})`} inputMode="decimal" placeholder="7.50" error={errors.amount} />
          <TextField name="intervalCount" label="Every" inputMode="numeric" defaultValue="1" error={errors.intervalCount} />
          <SelectField label="Period" value={period} onChange={(v) => setPeriod(v as Interval)} items={[...INTERVALS]} />
          <SubmitButton pending={add.isPending} size="default" className="sm:mt-6">
            Add
          </SubmitButton>
        </div>
      </FieldSet>
    </form>
  )
}

import { MinusIcon, PlusIcon } from "lucide-react"
import { useId, useMemo, useState, type FormEvent, type ReactNode } from "react"

import { FormAlert } from "@/components/form/form-alert"
import { PasswordField, TextField } from "@/components/form/form-field"
import { SubmitButton } from "@/components/form/submit-button"
import { describeActionError } from "@/components/feedback/error-message"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field"
import { Separator } from "@/components/ui/separator"
import { Textarea } from "@/components/ui/textarea"
import { describeInterval, formatMoney, periodLabel } from "@/features/billing/format"
import { formatMib } from "@/features/vms/vm-badges"
import { ApiError } from "@/lib/api"
import { cn } from "@/lib/utils"
import type { NewOrder, StoreCatalog, StoreImage, StorePrice, StoreProduct } from "./api"

// Mirrors src/vms/vms.schemas.ts and src/billing/billing.schemas.ts.
const HOSTNAME = /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)*$/
const SSH_KEY =
  /^(ssh-(rsa|ed25519|dss)|ecdsa-sha2-nistp(256|384|521)|sk-(ssh-ed25519|ecdsa-sha2-nistp256)@openssh\.com) [A-Za-z0-9+/=]+( .{0,200})?$/

const periodKey = (p: Pick<StorePrice, "interval" | "intervalCount">) => `${p.interval}:${p.intervalCount}`

/** What one unit of an add-on adds: "1 IPv4 address", "+10 GiB disk". */
function describeAddon(product: StoreProduct): string {
  const n = product.unitSize ?? 1
  switch (product.resource) {
    case "ipv4":
      return `${n} IPv4 address${n === 1 ? "" : "es"}`
    case "disk":
      return `${n} GiB disk`
    case "memory":
      return `${formatMib(n)} memory`
    case "cores":
      return `${n} vCPU`
    default:
      return product.name
  }
}

/** A selectable card for a radio group: the native radio does the work, the card is its label. */
function ChoiceCard({
  name,
  value,
  checked,
  onChange,
  children,
}: {
  name: string
  value: string
  checked: boolean
  onChange: (value: string) => void
  children: ReactNode
}) {
  return (
    <label
      className={cn(
        "relative flex cursor-pointer flex-col gap-1 rounded-lg border bg-card p-4 transition-colors hover:border-foreground/30 has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
        checked && "border-primary ring-1 ring-primary hover:border-primary"
      )}
    >
      <input type="radio" name={name} value={value} checked={checked} onChange={() => onChange(value)} className="sr-only" />
      {children}
    </label>
  )
}

/** A number with − and + buttons, for add-on quantities. */
function Stepper({ label, value, max, onChange }: { label: string; value: number; max: number; onChange: (n: number) => void }) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label={label}>
      <Button type="button" variant="outline" size="icon-sm" aria-label={`Fewer: ${label}`} disabled={value <= 0} onClick={() => onChange(value - 1)}>
        <MinusIcon />
      </Button>
      <output aria-live="polite" className="w-8 text-center tabular-nums">
        {value}
      </output>
      <Button type="button" variant="outline" size="icon-sm" aria-label={`More: ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)}>
        <PlusIcon />
      </Button>
    </div>
  )
}

type Errors = Partial<Record<"hostname" | "sshKeys" | "password", string>>

/**
 * The store: pick a package, how often to pay, an operating system and any
 * add-ons, name the machine and say how to sign in, then pay on Stripe.
 */
export function StoreForm({
  catalog,
  pending,
  error,
  onSubmit,
}: {
  catalog: StoreCatalog
  pending: boolean
  error: unknown
  onSubmit: (order: NewOrder) => void
}) {
  const ids = useId()
  const [packageId, setPackageId] = useState(catalog.packages[0]?.id ?? "")
  const pkg = catalog.packages.find((p) => p.id === packageId) ?? catalog.packages[0]
  // The period is kept by its interval, so it survives a change of package that also sells it.
  const [period, setPeriod] = useState(() => (pkg?.prices[0] ? periodKey(pkg.prices[0]) : ""))
  const price = pkg?.prices.find((p) => periodKey(p) === period) ?? pkg?.prices[0]
  const [imageId, setImageId] = useState(catalog.images[0]?.id ?? "")
  const [quantities, setQuantities] = useState<Record<string, number>>({})
  const [errors, setErrors] = useState<Errors>({})

  // Add-ons sold on the chosen period (a subscription bills every line on one period).
  const addons = useMemo(
    () =>
      catalog.addons
        .map((product) => ({ product, price: price && product.prices.find((p) => periodKey(p) === periodKey(price)) }))
        .filter((a): a is { product: StoreProduct; price: StorePrice } => !!a.price),
    [catalog.addons, price]
  )
  const chosenAddons = addons.filter((a) => (quantities[a.product.id] ?? 0) > 0)
  const total = (price?.unitAmount ?? 0) + chosenAddons.reduce((sum, a) => sum + a.price.unitAmount * quantities[a.product.id], 0)

  const imagesByFamily = useMemo(() => {
    const groups = new Map<string, StoreImage[]>()
    for (const image of catalog.images) {
      const family = image.family ?? "Other"
      groups.set(family, [...(groups.get(family) ?? []), image])
    }
    return [...groups]
  }, [catalog.images])

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const hostname = String(form.get("hostname") ?? "").trim()
    const sshKeys = String(form.get("sshKeys") ?? "").trim()
    const password = String(form.get("password") ?? "")
    const next: Errors = {}
    if (!hostname) next.hostname = "Give the machine a hostname."
    else if (hostname.length > 63 || !HOSTNAME.test(hostname)) next.hostname = "Use letters, digits, - and . (a DNS name), starting and ending with a letter or digit."
    const keys = sshKeys.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    if (keys.some((k) => !SSH_KEY.test(k))) next.sshKeys = "One OpenSSH public key per line, like ssh-ed25519 AAAA… you@laptop."
    if (password && password.length < 12) next.password = "Use at least 12 characters."
    else if (/[\s'"\\]/.test(password)) next.password = "No spaces, quotes or backslashes."
    if (!keys.length && !password && !next.sshKeys) next.sshKeys = "Give an SSH key or a password to sign in with."
    setErrors(next)
    const first = Object.keys(next)[0]
    if (first) {
      const element = event.currentTarget.elements.namedItem(first)
      if (element instanceof HTMLElement) element.focus()
      return
    }
    if (!price || !imageId) return
    onSubmit({
      priceId: price.id,
      imageId,
      hostname,
      addons: chosenAddons.map((a) => ({ productId: a.product.id, quantity: quantities[a.product.id] })),
      sshKeys: keys.length ? keys.join("\n") : null,
      password: password || null,
    })
  }

  const failure =
    error instanceof ApiError && error.status === 503
      ? "Ordering is unavailable right now. Try again later."
      : error
        ? describeActionError(error, { noun: "package", forbidden: "You can't order machines." })
        : null

  return (
    <form noValidate onSubmit={submit} className="grid gap-8 lg:grid-cols-[1fr_20rem] lg:items-start">
      <div className="flex flex-col gap-10">
        <FieldSet>
          <FieldLegend>Package</FieldLegend>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {catalog.packages.map((p) => {
              const from = p.prices.find((x) => price && periodKey(x) === periodKey(price)) ?? p.prices[0]
              return (
                <ChoiceCard key={p.id} name="package" value={p.id} checked={p.id === pkg?.id} onChange={setPackageId}>
                  <span className="font-medium">{p.name}</span>
                  <span className="text-sm text-muted-foreground tabular-nums">
                    {p.cores} vCPU · {formatMib(p.memoryMib ?? 0)} · {p.diskGib} GiB · {p.ipv4 ?? 1} IPv4
                  </span>
                  {p.description ? <span className="text-sm text-muted-foreground">{p.description}</span> : null}
                  <span className="mt-2 text-lg font-semibold tabular-nums">
                    {formatMoney(from.unitAmount, from.currency)}
                    <span className="text-sm font-normal text-muted-foreground"> / {describeInterval(from.interval, from.intervalCount)}</span>
                  </span>
                </ChoiceCard>
              )
            })}
          </div>
        </FieldSet>

        {pkg && pkg.prices.length > 1 ? (
          <FieldSet>
            <FieldLegend>Billing period</FieldLegend>
            <div className="grid gap-3 sm:grid-cols-3">
              {pkg.prices.map((p) => (
                <ChoiceCard key={p.id} name="period" value={periodKey(p)} checked={p.id === price?.id} onChange={setPeriod}>
                  <span className="font-medium">{periodLabel(p.interval, p.intervalCount)}</span>
                  <span className="text-sm text-muted-foreground tabular-nums">{formatMoney(p.unitAmount, p.currency)}</span>
                </ChoiceCard>
              ))}
            </div>
          </FieldSet>
        ) : null}

        <FieldSet>
          <FieldLegend>Operating system</FieldLegend>
          <div className="flex flex-col gap-4">
            {imagesByFamily.map(([family, images]) => (
              <div key={family} className="flex flex-col gap-2">
                {imagesByFamily.length > 1 ? <p className="text-sm text-muted-foreground">{family}</p> : null}
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {images.map((image) => (
                    <ChoiceCard key={image.id} name="image" value={image.id} checked={image.id === imageId} onChange={setImageId}>
                      <span className="font-medium">{image.name}</span>
                    </ChoiceCard>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </FieldSet>

        {addons.length ? (
          <FieldSet>
            <FieldLegend>Add-ons</FieldLegend>
            <ul className="divide-y rounded-lg border bg-card">
              {addons.map(({ product, price: addonPrice }) => (
                <li key={product.id} className="flex flex-wrap items-center justify-between gap-4 p-4">
                  <div className="flex flex-col">
                    <span className="font-medium">{product.name}</span>
                    <span className="text-sm text-muted-foreground">
                      {describeAddon(product)} each · {formatMoney(addonPrice.unitAmount, addonPrice.currency)} / {describeInterval(addonPrice.interval, addonPrice.intervalCount)}
                    </span>
                  </div>
                  <Stepper
                    label={product.name}
                    value={quantities[product.id] ?? 0}
                    max={product.maxQuantity ?? 1}
                    onChange={(n) => setQuantities((q) => ({ ...q, [product.id]: n }))}
                  />
                </li>
              ))}
            </ul>
          </FieldSet>
        ) : null}

        <FieldSet>
          <FieldLegend>Your machine</FieldLegend>
          <div className="flex max-w-xl flex-col gap-5">
            <TextField
              label="Hostname"
              name="hostname"
              placeholder="web1.example.com"
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="none"
              translate="no"
              error={errors.hostname}
              description="Its name on the network, and in your list of machines."
            />
            <Field data-invalid={errors.sshKeys ? true : undefined}>
              <FieldLabel htmlFor={`${ids}-keys`}>SSH public keys</FieldLabel>
              <Textarea
                id={`${ids}-keys`}
                name="sshKeys"
                rows={3}
                spellCheck={false}
                autoCapitalize="none"
                translate="no"
                placeholder="ssh-ed25519 AAAA… you@laptop"
                className="font-mono text-xs"
                aria-invalid={errors.sshKeys ? true : undefined}
                aria-describedby={`${ids}-keys-help`}
              />
              {errors.sshKeys ? (
                <FieldError id={`${ids}-keys-help`}>{errors.sshKeys}</FieldError>
              ) : (
                <FieldDescription id={`${ids}-keys-help`}>One per line. Give a key, a password, or both.</FieldDescription>
              )}
            </Field>
            <PasswordField
              label="Password"
              name="password"
              autoComplete="new-password"
              error={errors.password}
              description="For the default user, at least 12 characters. Optional if you gave a key."
            />
          </div>
        </FieldSet>
      </div>

      <Card className="lg:sticky lg:top-6">
        <CardHeader>
          <CardTitle>Summary</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {pkg && price ? (
            <dl className="flex flex-col gap-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt>{pkg.name}</dt>
                <dd className="tabular-nums">{formatMoney(price.unitAmount, price.currency)}</dd>
              </div>
              {chosenAddons.map((a) => (
                <div key={a.product.id} className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">
                    {quantities[a.product.id]} × {a.product.name}
                  </dt>
                  <dd className="tabular-nums">{formatMoney(a.price.unitAmount * quantities[a.product.id], a.price.currency)}</dd>
                </div>
              ))}
              <Separator className="my-1" />
              <div className="flex justify-between gap-4 text-base font-semibold">
                <dt>Total</dt>
                <dd className="tabular-nums">
                  {formatMoney(total, price.currency)}
                  <span className="text-sm font-normal text-muted-foreground"> / {describeInterval(price.interval, price.intervalCount)}</span>
                </dd>
              </div>
            </dl>
          ) : null}
          <FormAlert>{failure}</FormAlert>
          <SubmitButton pending={pending} className="w-full">
            Continue to payment
          </SubmitButton>
          <p className="text-xs text-muted-foreground">
            You'll pay on Stripe. Your machine is set up as soon as the payment goes through, and you can cancel any time from Billing.
          </p>
        </CardContent>
      </Card>
    </form>
  )
}

import { useId, useState } from "react"
import { z } from "zod"

import { SelectField, SwitchField } from "@/components/form/choice-fields"
import { FormAlert } from "@/components/form/form-alert"
import { TextField } from "@/components/form/form-field"
import { SubmitButton } from "@/components/form/submit-button"
import { useSchemaForm } from "@/components/form/use-schema-form"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { parseMoney } from "@/features/billing/format"
import { describeAdminError } from "../describe-error"
import {
  ADDON_RESOURCES,
  INTERVALS,
  useCreateAddon,
  useCreatePackage,
  useUpdateProduct,
  type AddonResource,
  type Interval,
  type Product,
  type ProductKind,
} from "./api"

const int = (min: number, max: number, message: string) =>
  z
    .string()
    .trim()
    .regex(/^-?\d+$/, message)
    .transform(Number)
    .refine((n) => n >= min && n <= max, message)

const common = {
  name: z.string().trim().min(1, "Give it a name.").max(250, "Use at most 250 characters."),
  description: z.string().max(5000, "Use at most 5000 characters."),
  sortOrder: int(-1000, 1000, "A number from -1000 to 1000; lowest is listed first."),
}
const packageFields = {
  cores: int(1, 256, "From 1 to 256 vCPUs."),
  memoryMib: int(256, 4 * 1024 * 1024, "At least 256 MiB."),
  diskGib: int(1, 64 * 1024, "At least 1 GiB."),
  ipv4: int(1, 64, "From 1 to 64 addresses."),
}
const addonFields = {
  unitSize: int(1, 1024 * 1024, "At least 1."),
  maxQuantity: int(1, 64, "From 1 to 64."),
}
const firstPrice = {
  amount: z.string(),
  intervalCount: int(1, 36, "From 1 to 36."),
}

const schemaFor = (kind: ProductKind, creating: boolean) =>
  z.object({
    ...common,
    ...(kind === "package" ? packageFields : addonFields),
    ...(creating ? firstPrice : {}),
  })

const KIND_NOUN: Record<ProductKind, string> = { package: "package", addon: "add-on" }

/**
 * A package or add-on: new (with its first price), or a product's own
 * fields. Every change goes to Stripe first; prices are managed apart, as
 * Stripe can't change a price's amount.
 */
export function ProductDialog({
  kind,
  product,
  currency,
  open,
  onClose,
}: {
  kind: ProductKind
  /** Editing this product; absent when creating. */
  product?: Product
  currency: string
  open: boolean
  onClose: () => void
}) {
  const noun = KIND_NOUN[kind]
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{product ? `Edit ${product.name}` : `New ${noun}`}</DialogTitle>
          <DialogDescription>
            {product
              ? "Saved to Stripe, then here. Subscriptions already sold keep what they bought."
              : kind === "package"
                ? "A machine size the store sells. It's created on Stripe as a product with a recurring price."
                : "Extra resources a customer can add to a package, a number of units at a time."}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so the form starts from the product each time. */}
        {open ? <ProductForm kind={kind} product={product} currency={currency} onDone={onClose} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function ProductForm({
  kind,
  product,
  currency,
  onDone,
}: {
  kind: ProductKind
  product?: Product
  currency: string
  onDone: () => void
}) {
  const creating = !product
  const createPackage = useCreatePackage()
  const createAddon = useCreateAddon()
  const update = useUpdateProduct(product?.id ?? "")
  const mutation = creating ? (kind === "package" ? createPackage : createAddon) : update
  const [active, setActive] = useState(product?.active ?? true)
  const [resource, setResource] = useState<AddonResource>(product?.resource ?? "ipv4")
  const [period, setPeriod] = useState<Interval>("month")
  const unit = ADDON_RESOURCES.find((r) => r.value === resource)?.unit ?? ""

  const succeed = (name: string) => {
    toast.add({ title: creating ? `${KIND_NOUN[kind][0].toUpperCase()}${KIND_NOUN[kind].slice(1)} created` : "Saved", description: name, type: "success" })
    onDone()
  }
  const fail = (error: unknown) =>
    toast.add({ title: creating ? `Couldn't create the ${KIND_NOUN[kind]}` : "Couldn't save", description: describeAdminError(error, KIND_NOUN[kind]), type: "error" })

  const { errors, formProps } = useSchemaForm(schemaFor(kind, creating), (values, { setFieldError }) => {
    const v = values as Record<string, string | number>
    const fields = {
      name: v.name as string,
      description: (v.description as string).trim() || null,
      sortOrder: v.sortOrder as number,
      active,
    }
    if (creating) {
      const unitAmount = parseMoney(String(v.amount), currency)
      if (unitAmount === null) return setFieldError("amount", `An amount in ${currency.toUpperCase()}, like 7.50.`)
      if (period === "year" && (v.intervalCount as number) > 3) return setFieldError("intervalCount", "Stripe bills at most every 3 years.")
      const prices = [{ unitAmount, interval: period, intervalCount: v.intervalCount as number }]
      if (kind === "package") {
        createPackage.mutate(
          { ...fields, cores: v.cores as number, memoryMib: v.memoryMib as number, diskGib: v.diskGib as number, ipv4: v.ipv4 as number, prices },
          { onSuccess: ({ product: p }) => succeed(p.name), onError: fail }
        )
      } else {
        createAddon.mutate(
          { ...fields, resource, unitSize: v.unitSize as number, maxQuantity: v.maxQuantity as number, prices },
          { onSuccess: ({ product: p }) => succeed(p.name), onError: fail }
        )
      }
      return
    }
    const spec =
      kind === "package"
        ? { cores: v.cores as number, memoryMib: v.memoryMib as number, diskGib: v.diskGib as number, ipv4: v.ipv4 as number }
        : { unitSize: v.unitSize as number, maxQuantity: v.maxQuantity as number }
    update.mutate({ ...fields, ...spec }, { onSuccess: ({ product: p }) => succeed(p.name), onError: fail })
  })

  return (
    <form {...formProps}>
      <FieldGroup>
        <FormAlert>{mutation.isError ? describeAdminError(mutation.error, KIND_NOUN[kind]) : null}</FormAlert>
        <TextField name="name" label="Name" defaultValue={product?.name} autoComplete="off" error={errors.name} />
        <DescriptionField defaultValue={product?.description ?? ""} error={errors.description} />

        {kind === "package" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField name="cores" label="vCPUs" inputMode="numeric" defaultValue={String(product?.cores ?? 1)} error={errors.cores} />
            <TextField
              name="memoryMib"
              label="Memory (MiB)"
              inputMode="numeric"
              defaultValue={String(product?.memoryMib ?? 2048)}
              error={errors.memoryMib}
              description="2048 is 2 GiB."
            />
            <TextField name="diskGib" label="Disk (GiB)" inputMode="numeric" defaultValue={String(product?.diskGib ?? 40)} error={errors.diskGib} />
            <TextField name="ipv4" label="IPv4 addresses" inputMode="numeric" defaultValue={String(product?.ipv4 ?? 1)} error={errors.ipv4} />
          </div>
        ) : (
          <>
            {creating ? (
              <SelectField
                label="Adds"
                value={resource}
                onChange={(v) => setResource(v as AddonResource)}
                items={ADDON_RESOURCES.map((r) => ({ value: r.value, label: r.label }))}
                description="Can't change once created."
              />
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                name="unitSize"
                label={`Each unit adds (${unit})`}
                inputMode="numeric"
                defaultValue={String(product?.unitSize ?? 1)}
                error={errors.unitSize}
              />
              <TextField
                name="maxQuantity"
                label="Most units per machine"
                inputMode="numeric"
                defaultValue={String(product?.maxQuantity ?? 1)}
                error={errors.maxQuantity}
              />
            </div>
          </>
        )}

        {creating ? (
          <FieldSet>
            <FieldLegend variant="label">First price</FieldLegend>
            <div className="grid gap-4 sm:grid-cols-3">
              <TextField
                name="amount"
                label={`Amount (${currency.toUpperCase()})`}
                inputMode="decimal"
                placeholder="7.50"
                error={errors.amount}
              />
              <TextField name="intervalCount" label="Every" inputMode="numeric" defaultValue="1" error={errors.intervalCount} />
              <SelectField label="Period" value={period} onChange={(v) => setPeriod(v as Interval)} items={[...INTERVALS]} />
            </div>
            <FieldDescription>Add more billing periods afterwards; add-ons need a price on each period a package sells.</FieldDescription>
          </FieldSet>
        ) : null}

        <TextField
          name="sortOrder"
          label="Position in the store"
          inputMode="numeric"
          defaultValue={String(product?.sortOrder ?? 0)}
          error={errors.sortOrder}
          description="Lowest first."
        />
        <SwitchField label="On sale" checked={active} onChange={setActive} description="Off archives it: it leaves the store, and machines already sold keep it." />

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <SubmitButton pending={mutation.isPending} size="default">
            {creating ? `Create ${KIND_NOUN[kind]}` : "Save"}
          </SubmitButton>
        </DialogFooter>
      </FieldGroup>
    </form>
  )
}

function DescriptionField({ defaultValue, error }: { defaultValue: string; error?: string }) {
  const id = useId()
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>Description</FieldLabel>
      <Textarea
        id={id}
        name="description"
        rows={2}
        defaultValue={defaultValue}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-help`}
      />
      {error ? <FieldError id={`${id}-help`}>{error}</FieldError> : <FieldDescription id={`${id}-help`}>Shown in the store. Optional.</FieldDescription>}
    </Field>
  )
}

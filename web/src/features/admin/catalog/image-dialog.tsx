import { PlusIcon, XIcon } from "lucide-react"
import { useState } from "react"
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
import { FieldDescription, FieldGroup, FieldLegend, FieldSet } from "@/components/ui/field"
import { toast } from "@/components/ui/toast"
import { useAdminHosts } from "@/features/admin/hosts/api"
import { useAdminVms } from "@/features/admin/vms/api"
import { describeAdminError, isConflict } from "../describe-error"
import { OS_FAMILIES, useCreateImage, useUpdateImage, type OsFamily, type OsImage } from "./api"

const imageSchema = z.object({
  name: z.string().trim().min(1, "Give it a name, like Debian 13.").max(100, "Use at most 100 characters."),
  defaultUser: z
    .string()
    .trim()
    .regex(/^[a-z_][a-z0-9_-]{0,31}$/, "A Unix user name, like debian or root."),
  sortOrder: z
    .string()
    .trim()
    .regex(/^-?\d+$/, "A number from -1000 to 1000.")
    .transform(Number)
    .refine((n) => n >= -1000 && n <= 1000, "A number from -1000 to 1000."),
})

interface TemplateRow {
  key: string
  hostId: string
  vmid: string
  storage: string
}

/**
 * An operating system for the store: its name, the user cloud-init sets up,
 * and on each host the template VM new machines are cloned from. A host
 * without a template for it never gets machines with this OS.
 */
export function ImageDialog({ image, open, onClose }: { image?: OsImage; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{image ? `Edit ${image.name}` : "New operating system"}</DialogTitle>
          <DialogDescription>
            Machines are cloned from a cloud-init template on the host they're placed on. Give a template on every host that should offer it.
          </DialogDescription>
        </DialogHeader>
        {open ? <ImageForm image={image} onDone={onClose} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function ImageForm({ image, onDone }: { image?: OsImage; onDone: () => void }) {
  const create = useCreateImage()
  const update = useUpdateImage(image?.id ?? "")
  const mutation = image ? update : create
  const hosts = useAdminHosts({ pageSize: 100, sort: "name", order: "asc" })
  const [family, setFamily] = useState<OsFamily>(image?.family ?? "debian")
  const [active, setActive] = useState(image?.active ?? true)
  const [rows, setRows] = useState<TemplateRow[]>(() =>
    (image?.templates ?? []).map((t) => ({ key: crypto.randomUUID(), hostId: t.hostId, vmid: String(t.vmid), storage: t.storage ?? "" }))
  )
  const [rowError, setRowError] = useState<string | null>(null)
  const hostItems = (hosts.data?.items ?? []).map((h) => ({ value: h.id, label: h.name }))
  const change = (key: string, patch: Partial<TemplateRow>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  const { errors, formProps } = useSchemaForm(imageSchema, (values, { setFieldError }) => {
    const filled = rows.filter((r) => r.hostId)
    if (filled.some((r) => !r.vmid)) return setRowError("Choose a template on each host, or remove the host.")
    if (new Set(filled.map((r) => r.hostId)).size !== filled.length) return setRowError("One template per host.")
    setRowError(null)
    const body = {
      ...values,
      family,
      active,
      templates: filled.map((r) => ({ hostId: r.hostId, vmid: Number(r.vmid), storage: r.storage.trim() || null })),
    }
    const handlers = {
      onSuccess: ({ image: saved }: { image: OsImage }) => {
        toast.add({ title: image ? "Saved" : "Operating system added", description: saved.name, type: "success" })
        onDone()
      },
      onError: (error: unknown) => {
        if (isConflict(error)) setFieldError("name", "There's already an operating system with this name.")
      },
    }
    if (image) update.mutate(body, handlers)
    else create.mutate(body, handlers)
  })

  return (
    <form {...formProps}>
      <FieldGroup>
        <FormAlert>{mutation.isError && !isConflict(mutation.error) ? describeAdminError(mutation.error, "operating system") : null}</FormAlert>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="name" label="Name" defaultValue={image?.name} placeholder="Debian 13" autoComplete="off" error={errors.name} />
          <SelectField label="Family" value={family} onChange={(v) => setFamily(v as OsFamily)} items={[...OS_FAMILIES]} description="Groups it in the store." />
          <TextField
            name="defaultUser"
            label="Default user"
            defaultValue={image?.defaultUser ?? "debian"}
            spellCheck={false}
            autoCapitalize="none"
            translate="no"
            error={errors.defaultUser}
            description="The user cloud-init gives the customer's key and password."
          />
          <TextField
            name="sortOrder"
            label="Position in the store"
            inputMode="numeric"
            defaultValue={String(image?.sortOrder ?? 0)}
            error={errors.sortOrder}
            description="Lowest first."
          />
        </div>

        <FieldSet>
          <FieldLegend variant="label">Templates</FieldLegend>
          {rows.length ? (
            <ul className="flex flex-col gap-3">
              {rows.map((row) => (
                <TemplatePicker
                  key={row.key}
                  row={row}
                  hostItems={hostItems.filter((h) => h.value === row.hostId || !rows.some((r) => r.hostId === h.value))}
                  hostsLoading={hosts.isPending}
                  onChange={(patch) => change(row.key, patch)}
                  onRemove={() => setRows((rs) => rs.filter((r) => r.key !== row.key))}
                />
              ))}
            </ul>
          ) : (
            <FieldDescription>No templates yet: it isn't offered in the store until it has one.</FieldDescription>
          )}
          {rowError ? (
            <p role="alert" className="text-sm text-destructive">
              {rowError}
            </p>
          ) : null}
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={rows.length >= hostItems.length && !hosts.isPending}
              onClick={() => setRows((rs) => [...rs, { key: crypto.randomUUID(), hostId: "", vmid: "", storage: "" }])}
            >
              <PlusIcon data-icon="inline-start" />
              Add a host
            </Button>
          </div>
        </FieldSet>

        <SwitchField label="Offered in the store" checked={active} onChange={setActive} description="Off hides it from new orders; machines already made keep running." />

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <SubmitButton pending={mutation.isPending} size="default">
            {image ? "Save" : "Add operating system"}
          </SubmitButton>
        </DialogFooter>
      </FieldGroup>
    </form>
  )
}

/** One host's template: the host, then one of its template VMs (from the VM mirror). */
function TemplatePicker({
  row,
  hostItems,
  hostsLoading,
  onChange,
  onRemove,
}: {
  row: TemplateRow
  hostItems: { value: string; label: string }[]
  hostsLoading: boolean
  onChange: (patch: Partial<TemplateRow>) => void
  onRemove: () => void
}) {
  const vms = useAdminVms({ hostId: row.hostId || undefined, pageSize: 100, sort: "vmid", order: "asc" })
  const templates = row.hostId ? (vms.data?.items ?? []).filter((vm) => vm.template) : []
  const items = templates.map((vm) => ({ value: String(vm.vmid), label: `${vm.vmid} · ${vm.name}` }))
  // A template that's gone from the mirror still shows, so it can be seen and replaced.
  if (row.vmid && !items.some((i) => i.value === row.vmid)) items.unshift({ value: row.vmid, label: `${row.vmid} · not found` })

  return (
    <li className="grid items-start gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_1fr_8rem_auto]">
      <SelectField label="Host" value={row.hostId} onChange={(hostId) => onChange({ hostId, vmid: "" })} items={hostItems} loading={hostsLoading} />
      <SelectField
        label="Template"
        value={row.vmid}
        onChange={(vmid) => onChange({ vmid })}
        items={items}
        loading={!!row.hostId && vms.isPending}
        description={row.hostId && vms.isSuccess && !templates.length ? "No template VMs on this host. Sync its VMs if you just made one." : undefined}
      />
      <TextField
        label="Storage"
        value={row.storage}
        onChange={(e) => onChange({ storage: e.target.value })}
        placeholder="Template's"
        spellCheck={false}
        autoCapitalize="none"
        translate="no"
      />
      <Button type="button" variant="ghost" size="icon-sm" className="sm:mt-7" aria-label="Remove this host" onClick={onRemove}>
        <XIcon />
      </Button>
    </li>
  )
}

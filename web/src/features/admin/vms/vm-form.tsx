import { useId, useState, type ReactNode } from "react"
import { z } from "zod"

import { TextField } from "@/components/form/form-field"
import { FormAlert } from "@/components/form/form-alert"
import { SubmitButton } from "@/components/form/submit-button"
import { useSchemaForm } from "@/components/form/use-schema-form"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { formatMib } from "@/features/vms/vm-badges"
import { describeAdminError, isConflict } from "../describe-error"
import { UserPicker, type PickedUser } from "../users/user-picker"
import { OSTYPES, useVmOptions, type AdminVm, type IpMode, type VmInput } from "./api"

// Mirrors src/vms/vms.schemas.ts, which also refuses `,` and `=` in what goes into Proxmox's option strings.
const VM_NAME =
  /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)*$/
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/

const int = (min: number, max: number, message: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+$/, message)
    .transform(Number)
    .refine((n) => n >= min && n <= max, message)

const optionalInt = (min: number, max: number, message: string) =>
  z
    .string()
    .trim()
    .refine((v) => !v || (/^\d+$/.test(v) && Number(v) >= min && Number(v) <= max), message)
    .transform((v) => (v ? Number(v) : null))

/** The form's text fields; selects and switches are kept in state. */
const vmFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Give the VM a name.")
    .max(63, "Use at most 63 characters.")
    .regex(VM_NAME, "Use letters, digits, - and . (a DNS name), starting and ending with a letter or digit."),
  vmid: optionalInt(100, 999_999_999, "A VMID is a number from 100 up.").optional(),
  cores: int(1, 256, "From 1 to 256 cores."),
  sockets: int(1, 4, "From 1 to 4 sockets."),
  memoryMib: int(64, 4 * 1024 * 1024, "At least 64 MiB."),
  diskGib: int(1, 64 * 1024, "At least 1 GiB."),
  vlan: optionalInt(1, 4094, "A VLAN tag is 1 to 4094, or blank for none."),
  ipv4: z
    .string()
    .trim()
    .refine((v) => {
      if (!v) return true
      const [ip, prefix, ...rest] = v.split("/")
      return !rest.length && IPV4.test(ip) && /^\d+$/.test(prefix ?? "") && Number(prefix) <= 32
    }, "Give the address with its prefix, like 203.0.113.10/28.")
    .optional(),
  gateway: z
    .string()
    .trim()
    .refine((v) => !v || IPV4.test(v), "Not an IPv4 address.")
    .optional(),
  description: z.string().max(8000, "Use at most 8000 characters."),
})

export type VmFormValues = Omit<VmInput, "vmid"> & { vmid?: number }

const NONE = "__none__"

/**
 * The VM form: everything for a new VM, or a VM's settings. The host's
 * storages, ISOs and bridges are read from Proxmox. When editing, the host
 * and storage can't change and the disk can only grow.
 */
export function VmForm({
  vm,
  hosts,
  initialHostId,
  initialOwner,
  pending,
  error,
  submitLabel,
  onSubmit,
  footer,
}: {
  /** Editing this VM; absent when creating. */
  vm?: AdminVm
  /** Hosts to create on (enabled ones). Unused when editing. */
  hosts?: { id: string; name: string }[]
  initialHostId?: string
  /** Who a new VM is for, chosen beforehand (from a user's page). Unused when editing: the owner card changes it. */
  initialOwner?: PickedUser | null
  pending: boolean
  error: unknown
  submitLabel: string
  onSubmit: (values: VmFormValues) => void
  footer?: ReactNode
}) {
  const editing = !!vm
  const nic = vm?.nics[0]
  const [hostId, setHostId] = useState(vm?.hostId ?? initialHostId ?? hosts?.[0]?.id ?? "")
  const options = useVmOptions(hostId || undefined)
  const [storage, setStorage] = useState<string>(vm?.storage ?? "")
  const [bridge, setBridge] = useState<string>(nic?.bridge ?? "")
  const [iso, setIso] = useState<string>(vm?.iso ?? NONE)
  const [ostype, setOstype] = useState<string>(vm?.ostype ?? "l26")
  const [ipMode, setIpMode] = useState<IpMode>(
    nic?.ipv4 ? "static" : nic?.dhcp ? "dhcp" : "none"
  )
  const [kvm, setKvm] = useState(vm?.kvm ?? true)
  const [onboot, setOnboot] = useState(vm?.onboot ?? false)
  const [agent, setAgent] = useState(vm?.agent ?? true)
  const [start, setStart] = useState(false)
  const [owner, setOwner] = useState<PickedUser | null>(initialOwner ?? null)
  const ownerId = useId()
  const [selectErrors, setSelectErrors] = useState<Record<string, string>>({})

  // Defaults from the host once its options arrive: the first storage and bridge.
  const storages = options.data?.storages ?? []
  const bridges = options.data?.bridges ?? []
  const effectiveStorage = storage || storages[0]?.storage || ""
  const effectiveBridge = bridge || bridges[0]?.name || ""

  const { errors, formProps } = useSchemaForm(vmFormSchema, (values, { setFieldError }) => {
    const missing: Record<string, string> = {}
    if (!hostId) missing.hostId = "Choose a host."
    if (!editing && !owner) missing.ownerId = "Choose who the VM is for."
    if (!editing && !effectiveStorage) missing.storage = "This host has no storage for VM disks."
    if (!effectiveBridge) missing.bridge = "Choose a bridge for the network card."
    setSelectErrors(missing)
    if (Object.keys(missing).length) return
    if (ipMode === "static" && !values.ipv4) {
      setFieldError("ipv4", "Give the static address, like 203.0.113.10/28.")
      return
    }
    if (vm && values.diskGib * 1024 < vm.diskMib) {
      setFieldError("diskGib", `Disks can only grow: it's ${formatMib(vm.diskMib)} now.`)
      return
    }
    onSubmit({
      hostId,
      ownerId: owner?.id ?? vm?.ownerId ?? "",
      vmid: values.vmid ?? undefined,
      name: values.name,
      cores: values.cores,
      sockets: values.sockets,
      memoryMib: values.memoryMib,
      diskGib: values.diskGib,
      storage: effectiveStorage,
      bridge: effectiveBridge,
      vlan: values.vlan,
      iso: iso === NONE ? null : iso,
      ostype,
      kvm,
      onboot,
      agent,
      ipMode,
      ipv4: ipMode === "static" ? values.ipv4 || null : null,
      gateway: ipMode === "static" ? values.gateway || null : null,
      description: values.description.trim() || null,
      start,
    })
  })

  const serverError =
    error && !(isConflict(error) && !editing) ? describeAdminError(error, "VM") : null
  const vmidTaken = !editing && isConflict(error) ? describeAdminError(error) : null
  const optionsError = options.isError ? describeAdminError(options.error, "host") : null

  return (
    <form {...formProps}>
      <FieldGroup>
        <FormAlert>{serverError}</FormAlert>

        {editing ? null : (
          <FieldSet>
            <FieldLegend>Owner</FieldLegend>
            <Field data-invalid={selectErrors.ownerId ? true : undefined}>
              <UserPicker
                value={owner}
                onChange={(next) => {
                  setOwner(next)
                  setSelectErrors((current) => {
                    const next = { ...current }
                    delete next.ownerId
                    return next
                  })
                }}
                invalid={!!selectErrors.ownerId}
                describedBy={`${ownerId}-description`}
                label="Owner: search users by email"
              />
              {selectErrors.ownerId ? (
                <FieldError id={`${ownerId}-description`}>{selectErrors.ownerId}</FieldError>
              ) : (
                <FieldDescription id={`${ownerId}-description`}>
                  {owner
                    ? `For ${owner.email}: it's listed in their client area, where they can start, stop and reboot it.`
                    : "The user it's for. It's listed in their client area, where they can start, stop and reboot it."}
                </FieldDescription>
              )}
            </Field>
          </FieldSet>
        )}

        <FieldSet>
          <FieldLegend>Identity</FieldLegend>
          <FieldGroup>
            {editing ? null : (
              <SelectField
                label="Host"
                value={hostId}
                onChange={(v) => {
                  setHostId(v)
                  setStorage("")
                  setBridge("")
                  setIso(NONE)
                }}
                items={(hosts ?? []).map((h) => ({ value: h.id, label: h.name }))}
                error={selectErrors.hostId ?? optionsError}
                description="The Proxmox node the VM is made on."
              />
            )}
            <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <TextField
                name="name"
                label="Name"
                defaultValue={vm?.name}
                autoComplete="off"
                spellCheck={false}
                error={errors.name}
                description="A DNS name: letters, digits, - and ."
              />
              {editing ? (
                <TextField name="vmid-shown" label="VMID" value={vm.vmid} disabled readOnly />
              ) : (
                <TextField
                  name="vmid"
                  label="VMID"
                  inputMode="numeric"
                  placeholder={options.data ? String(options.data.nextVmid) : "auto"}
                  error={errors.vmid ?? vmidTaken}
                  description="Blank for the next free one."
                />
              )}
            </div>
            <SelectField
              label="Guest OS"
              value={ostype}
              onChange={setOstype}
              items={OSTYPES.map((o) => ({ value: o.value, label: o.label }))}
            />
          </FieldGroup>
        </FieldSet>

        <FieldSet>
          <FieldLegend>Hardware</FieldLegend>
          <FieldGroup>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <TextField name="cores" label="Cores" inputMode="numeric" defaultValue={vm?.cores ?? 1} error={errors.cores} />
              <TextField name="sockets" label="Sockets" inputMode="numeric" defaultValue={vm?.sockets ?? 1} error={errors.sockets} />
              <TextField
                name="memoryMib"
                label="Memory (MiB)"
                inputMode="numeric"
                defaultValue={vm?.memoryMib ?? 1024}
                error={errors.memoryMib}
              />
              <TextField
                name="diskGib"
                label="Disk (GiB)"
                inputMode="numeric"
                defaultValue={vm ? Math.ceil(vm.diskMib / 1024) || 1 : 16}
                error={errors.diskGib}
                description={editing ? "Can only grow." : undefined}
              />
            </div>
            {editing ? null : (
              <SelectField
                label="Disk storage"
                value={effectiveStorage}
                onChange={setStorage}
                items={storages.map((s) => ({
                  value: s.storage,
                  label: `${s.storage} (${s.type}, ${formatMib(Math.round(s.avail / 1024 / 1024))} free)`,
                }))}
                loading={options.isPending && !!hostId}
                error={selectErrors.storage}
              />
            )}
            <SelectField
              label="CD/DVD"
              value={iso}
              onChange={setIso}
              items={[
                { value: NONE, label: "No ISO" },
                ...(options.data?.isos ?? []).map((i) => ({ value: i.volid, label: i.volid })),
                // The VM's current ISO, even if the host no longer lists it.
                ...(vm?.iso && !options.data?.isos.some((i) => i.volid === vm.iso)
                  ? [{ value: vm.iso, label: vm.iso }]
                  : []),
              ]}
              loading={options.isPending && !!hostId}
              description={
                options.data && !options.data.isos.length
                  ? "This host has no ISO images. Upload one in Proxmox to install from it."
                  : "An installer to boot from."
              }
            />
            <SwitchField
              label="Hardware virtualisation (KVM)"
              checked={kvm}
              onChange={setKvm}
              description="Turn off only on nodes without KVM: the VM then runs in software emulation, which is much slower."
            />
          </FieldGroup>
        </FieldSet>

        <FieldSet>
          <FieldLegend>Network</FieldLegend>
          <FieldGroup>
            <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <SelectField
                label="Bridge"
                value={effectiveBridge}
                onChange={setBridge}
                items={[
                  ...bridges.map((b) => ({
                    value: b.name,
                    label: [b.name, b.cidr, b.comments].filter(Boolean).join(" · "),
                  })),
                  ...(nic?.bridge && !bridges.some((b) => b.name === nic.bridge)
                    ? [{ value: nic.bridge, label: nic.bridge }]
                    : []),
                ]}
                loading={options.isPending && !!hostId}
                error={selectErrors.bridge}
              />
              <TextField
                name="vlan"
                label="VLAN tag"
                inputMode="numeric"
                placeholder="none"
                defaultValue={nic?.vlan ?? ""}
                error={errors.vlan}
              />
            </div>
            <SelectField
              label="IP address (cloud-init)"
              value={ipMode}
              onChange={(v) => setIpMode(v as IpMode)}
              items={[
                { value: "none", label: "Not set: the guest configures itself" },
                { value: "dhcp", label: "DHCP" },
                { value: "static", label: "Static address" },
              ]}
              description={
                ipMode === "none"
                  ? undefined
                  : vm && !vm.cloudInit
                    ? "A cloud-init drive is added to apply it. The guest needs cloud-init installed."
                    : "Applied by cloud-init on boot. The guest needs cloud-init installed."
              }
            />
            {ipMode === "static" ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  name="ipv4"
                  label="Address"
                  placeholder="203.0.113.10/28"
                  defaultValue={nic?.ipv4 ?? ""}
                  spellCheck={false}
                  error={errors.ipv4}
                />
                <TextField
                  name="gateway"
                  label="Gateway"
                  placeholder="203.0.113.1"
                  defaultValue={nic?.gateway ?? ""}
                  spellCheck={false}
                  error={errors.gateway}
                />
              </div>
            ) : null}
          </FieldGroup>
        </FieldSet>

        <FieldSet>
          <FieldLegend>Options</FieldLegend>
          <FieldGroup>
            <SwitchField
              label="QEMU guest agent"
              checked={agent}
              onChange={setAgent}
              description="Lets Proxmox read the guest's addresses and shut it down cleanly. The guest needs qemu-guest-agent installed."
            />
            <SwitchField label="Start when the node boots" checked={onboot} onChange={setOnboot} />
            {editing ? null : (
              <SwitchField label="Start the VM once it's created" checked={start} onChange={setStart} />
            )}
            <DescriptionField defaultValue={vm?.description ?? ""} error={errors.description} />
          </FieldGroup>
        </FieldSet>

        <div className="flex flex-wrap items-center justify-end gap-2">
          {footer}
          <SubmitButton pending={pending} size="default">
            {submitLabel}
          </SubmitButton>
        </div>
      </FieldGroup>
    </form>
  )
}

function SelectField({
  label,
  value,
  onChange,
  items,
  description,
  error,
  loading,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  items: { value: string; label: string }[]
  description?: ReactNode
  error?: ReactNode
  loading?: boolean
}) {
  const id = useId()
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select
        items={items}
        value={value || null}
        disabled={loading}
        onValueChange={(next) => next !== null && onChange(String(next))}
      >
        <SelectTrigger
          id={id}
          className="w-full"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : description ? `${id}-description` : undefined}
        >
          <SelectValue placeholder={loading ? "Loading…" : "Choose…"} />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {error ? (
        <FieldError id={`${id}-error`}>{error}</FieldError>
      ) : description ? (
        <FieldDescription id={`${id}-description`}>{description}</FieldDescription>
      ) : null}
    </Field>
  )
}

function SwitchField({
  label,
  checked,
  onChange,
  description,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  description?: ReactNode
}) {
  const id = useId()
  return (
    <Field orientation="horizontal">
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        aria-describedby={description ? `${id}-description` : undefined}
      />
      <FieldContent>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {description ? (
          <FieldDescription id={`${id}-description`}>{description}</FieldDescription>
        ) : null}
      </FieldContent>
    </Field>
  )
}

function DescriptionField({ defaultValue, error }: { defaultValue: string; error?: string }) {
  const id = useId()
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>Notes</FieldLabel>
      <Textarea
        id={id}
        name="description"
        rows={3}
        defaultValue={defaultValue}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-description`}
      />
      {error ? (
        <FieldError id={`${id}-description`}>{error}</FieldError>
      ) : (
        <FieldDescription id={`${id}-description`}>
          Stored in Proxmox as the VM's description.
        </FieldDescription>
      )}
    </Field>
  )
}

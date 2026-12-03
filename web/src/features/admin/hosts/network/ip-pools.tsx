import { EllipsisIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { z } from "zod"

import { DataTable, type Column } from "@/components/data-table/data-table"
import { SectionError } from "@/components/feedback/section-error"
import { SelectField, SwitchField } from "@/components/form/choice-fields"
import { FormAlert } from "@/components/form/form-alert"
import { TextField } from "@/components/form/form-field"
import { SubmitButton } from "@/components/form/submit-button"
import { useSchemaForm } from "@/components/form/use-schema-form"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { FieldGroup } from "@/components/ui/field"
import { toast } from "@/components/ui/toast"
import { describeAdminError } from "../../describe-error"
import { useIpPools, usePutIpPool, useRemoveIpPool, type HostNetwork, type IpPool } from "./api"

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/

const poolSchema = z.object({
  cidr: z
    .string()
    .trim()
    .refine((v) => {
      const [ip, prefix, ...rest] = v.split("/")
      return !rest.length && IPV4.test(ip) && /^\d+$/.test(prefix ?? "") && Number(prefix) >= 8 && Number(prefix) <= 32
    }, "A subnet with its prefix, like 203.0.113.0/28."),
  gateway: z.string().trim().regex(IPV4, "The subnet's gateway, an IPv4 address."),
  vlan: z
    .string()
    .trim()
    .refine((v) => !v || (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 4094), "A VLAN tag is 1 to 4094, or blank for none.")
    .transform((v) => (v ? Number(v) : null)),
})

/**
 * The subnets machines from the store get their addresses from, on this
 * host: only free addresses (not in use, not reserved) are handed out, and
 * each machine's addresses come from one pool, on its bridge and VLAN.
 */
export function IpPools({ hostId, network }: { hostId: string; network: HostNetwork }) {
  const pools = useIpPools(hostId)
  const [editing, setEditing] = useState<IpPool | "new" | null>(null)

  const columns: Column<IpPool>[] = [
    {
      id: "cidr",
      header: "Subnet",
      cell: (p) => (
        <span className="flex items-center gap-2 font-mono" translate="no">
          {p.cidr}
          {p.enabled ? null : <Badge variant="secondary">Off</Badge>}
        </span>
      ),
    },
    { id: "gateway", header: "Gateway", cell: (p) => <span className="font-mono text-sm" translate="no">{p.gateway}</span> },
    {
      id: "bridge",
      header: "Bridge",
      cell: (p) => (
        <span className="font-mono text-sm" translate="no">
          {p.bridge}
          {p.vlan ? <span className="text-muted-foreground"> · VLAN {p.vlan}</span> : null}
        </span>
      ),
    },
    {
      id: "free",
      header: "Free",
      className: "tabular-nums text-sm",
      cell: (p) => (p.free === null ? <span className="text-muted-foreground">Not scanned</span> : p.free >= 4096 ? "4096+" : p.free),
    },
    { id: "actions", header: <span className="sr-only">Actions</span>, className: "w-0", cell: (p) => <PoolActions hostId={hostId} pool={p} onEdit={() => setEditing(p)} /> },
  ]

  return (
    <section aria-labelledby="pools-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="pools-heading" className="text-lg font-semibold">
            Address pools
          </h2>
          <p className="text-sm text-muted-foreground">
            Where machines ordered from the store get their IPv4 addresses. Without an enabled pool, nothing is placed on this host.
          </p>
        </div>
        <Button variant="outline" onClick={() => setEditing("new")}>
          <PlusIcon data-icon="inline-start" />
          Add pool
        </Button>
      </div>
      {pools.isError ? (
        <SectionError title="The pools couldn't be loaded" error={pools.error} onRetry={() => void pools.refetch()} />
      ) : (
        <DataTable
          label="Address pools"
          columns={columns}
          rows={pools.data}
          rowKey={(p) => p.cidr}
          loading={pools.isPending}
          empty={
            <Empty>
              <EmptyHeader>
                <EmptyTitle>No pools</EmptyTitle>
                <EmptyDescription>Add a subnet to sell machines on this host.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="outline" onClick={() => setEditing("new")}>
                  Add pool
                </Button>
              </EmptyContent>
            </Empty>
          }
        />
      )}
      <PoolDialog hostId={hostId} network={network} pool={editing === "new" ? undefined : (editing ?? undefined)} open={editing !== null} onClose={() => setEditing(null)} />
    </section>
  )
}

function PoolActions({ hostId, pool, onEdit }: { hostId: string; pool: IpPool; onEdit: () => void }) {
  const [confirming, setConfirming] = useState(false)
  const remove = useRemoveIpPool(hostId)
  const confirm = () =>
    remove.mutate(pool.cidr, {
      onSuccess: () => {
        toast.add({ title: "Pool removed", description: pool.cidr, type: "success" })
        setConfirming(false)
      },
      onError: (error) => toast.add({ title: "Couldn't remove the pool", description: describeAdminError(error, "pool"), type: "error" }),
    })
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${pool.cidr}`} />}>
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-40">
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={onEdit}>
              <PencilIcon />
              Edit…
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem variant="destructive" onClick={() => setConfirming(true)}>
              <Trash2Icon />
              Remove…
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {pool.cidr}?</AlertDialogTitle>
            <AlertDialogDescription>
              New machines no longer get addresses from it. Machines already using its addresses keep them. To pause it instead, edit it and turn it off.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={remove.isPending} onClick={confirm}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function PoolDialog({
  hostId,
  network,
  pool,
  open,
  onClose,
}: {
  hostId: string
  network: HostNetwork
  pool?: IpPool
  open: boolean
  onClose: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{pool ? `Edit ${pool.cidr}` : "Add an address pool"}</DialogTitle>
          <DialogDescription>A subnet routed to this node. Machines get a static address from it, on this bridge.</DialogDescription>
        </DialogHeader>
        {open ? <PoolForm hostId={hostId} network={network} pool={pool} onDone={onClose} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function PoolForm({ hostId, network, pool, onDone }: { hostId: string; network: HostNetwork; pool?: IpPool; onDone: () => void }) {
  const put = usePutIpPool(hostId)
  const bridges = network.interfaces.filter((i) => i.type === "bridge" || i.type === "OVSBridge")
  const [bridge, setBridge] = useState(pool?.bridge ?? bridges[0]?.name ?? "")
  const [enabled, setEnabled] = useState(pool?.enabled ?? true)
  const [bridgeError, setBridgeError] = useState<string | undefined>()

  const { errors, formProps } = useSchemaForm(poolSchema, (values) => {
    if (!bridge) return setBridgeError("Choose the bridge its machines connect to.")
    setBridgeError(undefined)
    put.mutate(
      { ...values, cidr: pool?.cidr ?? values.cidr, bridge, enabled },
      {
        onSuccess: ({ pool: saved }) => {
          toast.add({ title: pool ? "Pool saved" : "Pool added", description: saved.cidr, type: "success" })
          onDone()
        },
      }
    )
  })

  // Subnets the scan found that aren't pools yet, as a hint.
  const known = network.subnets.map((s) => s.cidr)

  return (
    <form {...formProps}>
      <FieldGroup>
        <FormAlert>{put.isError ? describeAdminError(put.error, "host") : null}</FormAlert>
        <TextField
          name="cidr"
          label="Subnet"
          defaultValue={pool?.cidr}
          readOnly={!!pool}
          placeholder="203.0.113.0/28"
          spellCheck={false}
          translate="no"
          list={pool ? undefined : `${hostId}-subnets`}
          error={errors.cidr}
          description={pool ? "A pool's subnet can't change: remove it and add another." : "Network form, with its prefix."}
        />
        {pool ? null : (
          <datalist id={`${hostId}-subnets`}>
            {known.map((cidr) => (
              <option key={cidr} value={cidr} />
            ))}
          </datalist>
        )}
        <TextField
          name="gateway"
          label="Gateway"
          defaultValue={pool?.gateway ?? network.subnets[0]?.gateway ?? ""}
          spellCheck={false}
          translate="no"
          error={errors.gateway}
        />
        <SelectField
          label="Bridge"
          value={bridge}
          onChange={setBridge}
          items={bridges.map((b) => ({ value: b.name, label: b.cidr ? `${b.name} (${b.cidr})` : b.name }))}
          error={bridgeError}
        />
        <TextField name="vlan" label="VLAN tag" inputMode="numeric" defaultValue={pool?.vlan ? String(pool.vlan) : ""} placeholder="None" error={errors.vlan} />
        <SwitchField label="Hand out addresses" checked={enabled} onChange={setEnabled} description="Off keeps the pool, but new machines aren't placed in it." />
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <SubmitButton pending={put.isPending} size="default">
            {pool ? "Save" : "Add pool"}
          </SubmitButton>
        </DialogFooter>
      </FieldGroup>
    </form>
  )
}

import { PencilIcon, SearchXIcon } from "lucide-react"
import { useState } from "react"

import { DataTable, type Column } from "@/components/data-table/data-table"
import { TablePagination } from "@/components/data-table/table-pagination"
import {
  TableFilter,
  TableSearch,
  TableToolbar,
} from "@/components/data-table/table-toolbar"
import { SectionError } from "@/components/feedback/section-error"
import { SubmitButton } from "@/components/form/submit-button"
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
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { listQuery, type useListParams } from "@/lib/list-params"
import { describeAdminError } from "../../describe-error"
import {
  useHostIps,
  useUpdateIp,
  type AddressRow,
  type AddressStatus,
  type AddressUser,
  type HostNetwork,
  type IP_FILTERS,
  type IP_SORTS,
} from "./api"

export type IpListParams = ReturnType<
  typeof useListParams<(typeof IP_SORTS)[number], (typeof IP_FILTERS)[number]>
>

const STATUS_OPTIONS = [
  { value: "free", label: "Free" },
  { value: "used", label: "In use" },
  { value: "reserved", label: "Reserved" },
  { value: "conflict", label: "Conflicts" },
  { value: "noted", label: "Has a note" },
]

const STATUS: Record<
  AddressStatus,
  {
    label: string
    variant: "default" | "secondary" | "outline" | "destructive"
  }
> = {
  network: { label: "Network", variant: "secondary" },
  broadcast: { label: "Broadcast", variant: "secondary" },
  gateway: { label: "Gateway", variant: "secondary" },
  host: { label: "Node", variant: "default" },
  guest: { label: "In use", variant: "default" },
  conflict: { label: "Conflict", variant: "destructive" },
  reserved: { label: "Reserved", variant: "outline" },
  free: { label: "Free", variant: "outline" },
}

function describeUser(u: AddressUser): string {
  if (u.kind === "node") return `This node (${u.interface})`
  if (u.kind === "gateway") return "Gateway for its guests"
  const label = `${u.kind === "qemu" ? "VM" : "CT"} ${u.vmid}${u.name ? ` ${u.name}` : ""}`
  return [label, u.nic, u.source === "runtime" ? "(running)" : null]
    .filter(Boolean)
    .join(" ")
}

/** Every address in the node's subnets (or the notable ones of very large subnets), with who uses it. */
export function IpTable({
  hostId,
  network,
  list,
}: {
  hostId: string
  network: HostNetwork
  list: IpListParams
}) {
  const { params } = list
  const query = useHostIps(hostId, listQuery(params), true)
  const [editing, setEditing] = useState<AddressRow | null>(null)
  const big = network.subnets.filter((s) => !s.enumerated)

  const columns: Column<AddressRow, (typeof IP_SORTS)[number]>[] = [
    {
      id: "address",
      header: "Address",
      sortKey: "address",
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-mono" translate="no">
            {r.address}
          </span>
          <span
            className="font-mono text-xs text-muted-foreground"
            translate="no"
          >
            {r.subnet}
          </span>
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (r) => (
        <span className="flex flex-wrap gap-1">
          <Badge variant={STATUS[r.status].variant}>
            {STATUS[r.status].label}
          </Badge>
          {r.reserved && r.status !== "reserved" ? (
            <Badge variant="outline">Reserved</Badge>
          ) : null}
        </span>
      ),
    },
    {
      id: "users",
      header: "Used by",
      className: "whitespace-normal",
      cell: (r) =>
        r.users.length ? (
          <ul className="flex flex-col">
            {r.users.map((u, i) => (
              <li key={i}>{describeUser(u)}</li>
            ))}
          </ul>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      id: "note",
      header: "Note",
      className: "whitespace-normal max-w-80 break-words",
      cell: (r) => r.note ?? <span className="text-muted-foreground">—</span>,
    },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      className: "w-0 text-right",
      cell: (r) =>
        r.status === "network" || r.status === "broadcast" ? null : (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Edit ${r.address}`}
            onClick={() => setEditing(r)}
          >
            <PencilIcon />
          </Button>
        ),
    },
  ]

  return (
    <div className="flex flex-col gap-4">
      <TableToolbar>
        <TableSearch
          label="Search addresses, guests and notes"
          placeholder="Search address, guest, note…"
          value={params.search}
          onSearch={list.setSearch}
        />
        <TableFilter
          label="Filter by subnet"
          allLabel="All subnets"
          value={params.filters.subnet}
          options={network.subnets.map((s) => ({
            value: s.cidr,
            label: s.cidr,
          }))}
          onChange={(v) => list.setFilter("subnet", v)}
        />
        <TableFilter
          label="Filter by status"
          allLabel="Any status"
          value={params.filters.status}
          options={STATUS_OPTIONS}
          onChange={(v) => list.setFilter("status", v)}
        />
        {list.narrowed ? (
          <Button variant="ghost" onClick={list.clear}>
            Clear filters
          </Button>
        ) : null}
      </TableToolbar>

      {big.length ? (
        <p className="text-sm text-muted-foreground">
          {big.map((s) => s.cidr).join(", ")} {big.length === 1 ? "is" : "are"}{" "}
          too large to list every address: only addresses in use, reserved or
          with a note are shown there.
        </p>
      ) : null}

      {query.isError && !query.data ? (
        <SectionError
          title="Addresses couldn't be loaded"
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <>
          <DataTable
            label="Addresses"
            columns={columns}
            rows={query.data?.items}
            rowKey={(r) => r.address}
            sort={params.sort}
            order={params.order}
            onSort={list.toggleSort}
            loading={query.isPending}
            fetching={query.isFetching}
            empty={
              list.narrowed ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <SearchXIcon />
                    </EmptyMedia>
                    <EmptyTitle>No addresses match</EmptyTitle>
                    <EmptyDescription>
                      Try another search, or clear the filters.
                    </EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button variant="outline" onClick={list.clear}>
                      Clear filters
                    </Button>
                  </EmptyContent>
                </Empty>
              ) : (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>No addresses</EmptyTitle>
                    <EmptyDescription>
                      No IPv4 subnets were found on this node.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              )
            }
          />
          {query.data ? (
            <TablePagination
              noun="addresses"
              page={query.data.page}
              pageSize={query.data.pageSize}
              total={query.data.total}
              totalPages={query.data.totalPages}
              onPageChange={list.setPage}
              onPageSizeChange={list.setPageSize}
            />
          ) : null}
        </>
      )}

      <Dialog
        open={!!editing}
        onOpenChange={(open) => !open && setEditing(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-mono">{editing?.address}</DialogTitle>
            <DialogDescription>
              Kept in virtman only: nothing changes on the Proxmox node. A
              reserved address isn't offered as free.
            </DialogDescription>
          </DialogHeader>
          {/* Mounted per address, so the form starts from its current values. */}
          {editing ? (
            <EditIpForm
              key={editing.address}
              hostId={hostId}
              row={editing}
              onDone={() => setEditing(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function EditIpForm({
  hostId,
  row,
  onDone,
}: {
  hostId: string
  row: AddressRow
  onDone: () => void
}) {
  const [reserved, setReserved] = useState(row.reserved)
  const [note, setNote] = useState(row.note ?? "")
  const update = useUpdateIp(hostId)
  const trimmed = note.trim()
  const changed = reserved !== row.reserved || trimmed !== (row.note ?? "")

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!changed) return onDone()
        update.mutate(
          { address: row.address, reserved, note: trimmed || null },
          {
            onSuccess: () => {
              toast.add({
                title: "Address updated",
                description: row.address,
                type: "success",
              })
              onDone()
            },
            onError: (error) =>
              toast.add({
                title: "Couldn't update the address",
                description: describeAdminError(error, "address"),
                type: "error",
              }),
          }
        )
      }}
    >
      <FieldGroup>
        <Field orientation="horizontal">
          <input
            id="ip-reserved"
            type="checkbox"
            checked={reserved}
            onChange={(e) => setReserved(e.target.checked)}
            className="size-4 accent-primary"
          />
          <FieldLabel htmlFor="ip-reserved">Reserved</FieldLabel>
        </Field>
        {row.users.length && reserved && !row.reserved ? (
          <FieldDescription>
            It's in use now; it stays reserved after its user lets it go.
          </FieldDescription>
        ) : null}
        <Field>
          <FieldLabel htmlFor="ip-note">Note</FieldLabel>
          <Textarea
            id="ip-note"
            value={note}
            maxLength={500}
            rows={3}
            placeholder="e.g. held for customer 42's firewall"
            onChange={(e) => setNote(e.target.value)}
          />
          <FieldDescription>Leave empty to remove it.</FieldDescription>
        </Field>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            Cancel
          </DialogClose>
          <SubmitButton size="default" pending={update.isPending}>
            Save
          </SubmitButton>
        </DialogFooter>
      </FieldGroup>
    </form>
  )
}

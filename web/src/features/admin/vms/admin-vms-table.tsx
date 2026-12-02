import { MonitorIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Link } from "react-router"

import type { Column } from "@/components/data-table/data-table"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { adminVmScope } from "@/features/vms/scope"
import { VmsTable, type VmTableFilter } from "@/features/vms/vms-table"
import { useAdminHosts } from "../hosts/api"
import type { AdminVm } from "./api"
import { VmOwnerLink } from "./vm-owner"

const hostColumn: Column<AdminVm, string> = {
  id: "host",
  header: "Host",
  sortKey: "host",
  cell: (vm) => (
    <Link to={`/admin/hosts/${vm.hostId}?tab=vms`} className="underline-offset-4 hover:underline">
      {vm.hostName}
    </Link>
  ),
}

const ownerColumn: Column<AdminVm, string> = {
  id: "owner",
  header: "Owner",
  sortKey: "owner",
  cell: (vm) => <VmOwnerLink vm={vm} />,
}

const OWNER_FILTER: VmTableFilter = {
  name: "ownerId",
  label: "Filter by owner",
  allLabel: "Any owner",
  options: [{ value: "none", label: "Unassigned" }],
}

/**
 * The shared VM table with what only admins see: each VM's host and owner.
 * `hostId` (a host's page) or `ownerId` (a user's page) narrows it to one,
 * and drops that column and filter.
 */
export function AdminVmsTable({
  hostId,
  ownerId,
  actions,
  empty,
}: {
  hostId?: string
  ownerId?: string
  actions?: ReactNode
  empty?: ReactNode
}) {
  const hosts = useAdminHosts({ pageSize: 100, sort: "name", order: "asc" })
  const hostFilter: VmTableFilter = {
    name: "hostId",
    label: "Filter by host",
    allLabel: "All hosts",
    options: (hosts.data?.items ?? []).map((h) => ({ value: h.id, label: h.name })),
  }

  return (
    <VmsTable<AdminVm>
      scope={adminVmScope}
      columns={[...(hostId ? [] : [hostColumn]), ...(ownerId ? [] : [ownerColumn])]}
      filters={[...(hostId ? [] : [hostFilter]), ...(ownerId ? [] : [OWNER_FILTER])]}
      query={{ ...(hostId ? { hostId } : {}), ...(ownerId ? { ownerId } : {}) }}
      // On a host's or user's page the table shares the URL with the page's tabs.
      prefix={hostId || ownerId ? "vm." : ""}
      searchPlaceholder={ownerId ? "Search name or VMID…" : "Search name, VMID or owner…"}
      actions={actions}
      empty={
        empty ?? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MonitorIcon />
              </EmptyMedia>
              <EmptyTitle>No VMs</EmptyTitle>
              <EmptyDescription>
                {ownerId
                  ? "Nothing is assigned to this user yet."
                  : hostId
                    ? "This host has no QEMU VMs, or it hasn't been synced yet."
                    : "No host has QEMU VMs, or they haven't been synced yet."}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )
      }
    />
  )
}

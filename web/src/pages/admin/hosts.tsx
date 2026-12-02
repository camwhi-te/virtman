import { PageHeader } from "@/components/layout/page-header"
import { HostsTable } from "@/features/admin/hosts/hosts-table"

export default function AdminHostsPage() {
  return (
    <>
      <PageHeader title="Hosts" description="The Proxmox VE nodes virtman manages, and whether it can reach them." />
      <HostsTable />
    </>
  )
}

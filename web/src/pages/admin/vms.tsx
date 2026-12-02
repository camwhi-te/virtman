import { PlusIcon } from "lucide-react"
import { Link } from "react-router"

import { PageHeader } from "@/components/layout/page-header"
import { Button } from "@/components/ui/button"
import { AdminVmsTable } from "@/features/admin/vms/admin-vms-table"
import { SyncNow } from "@/features/admin/vms/sync-now"

export default function AdminVmsPage() {
  return (
    <>
      <PageHeader
        title="VMs"
        description="Every QEMU VM on your hosts, as last read from Proxmox, and who owns it."
        actions={<SyncNow />}
      />
      <AdminVmsTable
        actions={
          <Button render={<Link to="/admin/vms/new" />}>
            <PlusIcon data-icon="inline-start" />
            New VM
          </Button>
        }
      />
    </>
  )
}

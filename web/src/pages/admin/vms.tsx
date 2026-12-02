import { PlusIcon } from "lucide-react"
import { Link } from "react-router"

import { PageHeader } from "@/components/layout/page-header"
import { Button } from "@/components/ui/button"
import { SyncNow } from "@/features/admin/vms/sync-now"
import { VmsTable } from "@/features/admin/vms/vms-table"

export default function AdminVmsPage() {
  return (
    <>
      <PageHeader
        title="VMs"
        description="Every QEMU VM on your hosts, as last read from Proxmox."
        actions={<SyncNow />}
      />
      <VmsTable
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

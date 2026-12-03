import { Link, useParams } from "react-router"

import { useAdminVm } from "@/features/admin/vms/api"
import { VmActions } from "@/features/admin/vms/vm-actions"
import { VmLog } from "@/features/admin/vms/vm-log"
import { VmOverview } from "@/features/admin/vms/vm-overview"
import { VmOwnerLink } from "@/features/admin/vms/vm-owner"
import { Badge } from "@/components/ui/badge"
import { adminVmScope } from "@/features/vms/scope"
import { VmHeader, VmPage, VmSuspendedAlert, VmTabs } from "@/features/vms/vm-page"
import { VmPerformance } from "@/features/vms/vm-performance"

export default function AdminVmPage() {
  const { id = "" } = useParams()
  const query = useAdminVm(id)
  return (
    <VmPage scope={adminVmScope} query={query}>
      {(vm) => (
        <>
          <VmHeader
            vm={vm}
            subtitle={
              <>
                {" on "}
                <Link to={`/admin/hosts/${vm.hostId}?tab=vms`} className="underline-offset-4 hover:underline">
                  {vm.hostName}
                </Link>
                {" · "}
                <VmOwnerLink vm={vm} />
              </>
            }
            badges={vm.ownerId ? null : <Badge variant="outline">Unassigned</Badge>}
            actions={<VmActions vm={vm} />}
          />
          <VmSuspendedAlert vm={vm} />
          <VmTabs
            tabs={[
              { value: "overview", label: "Overview", content: <VmOverview vm={vm} /> },
              { value: "performance", label: "Performance", content: <VmPerformance scope={adminVmScope} vm={vm} /> },
              { value: "history", label: "History", content: <VmLog vmId={vm.id} /> },
            ]}
          />
        </>
      )}
    </VmPage>
  )
}

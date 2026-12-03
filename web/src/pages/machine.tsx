import { Link, useParams } from "react-router"

import { Button } from "@/components/ui/button"
import { useVm } from "@/features/vms/api"
import { clientVmScope } from "@/features/vms/scope"
import { VmHeader, VmPage, VmSuspendedAlert, VmTabs } from "@/features/vms/vm-page"
import { VmHardwareCard, VmOverviewGrid, VmRecordCard, VmRuntimeCard } from "@/features/vms/vm-overview"
import { VmPerformance } from "@/features/vms/vm-performance"
import { VmPowerActions } from "@/features/vms/vm-power-actions"

/** One of the user's own VMs: the same page as the admin area's, without what only admins can do. */
export default function MachinePage() {
  const { id = "" } = useParams()
  const query = useVm(clientVmScope, id)
  return (
    <VmPage scope={clientVmScope} query={query}>
      {(vm) => (
        <>
          <VmHeader vm={vm} actions={<VmPowerActions scope={clientVmScope} vm={vm} />} />
          <VmSuspendedAlert
            vm={vm}
            action={
              <Button size="sm" variant="outline" render={<Link to="/billing" />}>
                Go to billing
              </Button>
            }
          />
          <VmTabs
            tabs={[
              {
                value: "overview",
                label: "Overview",
                content: (
                  <VmOverviewGrid>
                    <VmRuntimeCard vm={vm} />
                    <VmHardwareCard vm={vm} />
                    <VmRecordCard vm={vm} />
                  </VmOverviewGrid>
                ),
              },
              { value: "performance", label: "Performance", content: <VmPerformance scope={clientVmScope} vm={vm} /> },
            ]}
          />
        </>
      )}
    </VmPage>
  )
}

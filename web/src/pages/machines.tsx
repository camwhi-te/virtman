import { PageHeader } from "@/components/layout/page-header"
import { MachinesEmpty } from "@/features/vms/machines-empty"
import { clientVmScope } from "@/features/vms/scope"
import { VmsTable } from "@/features/vms/vms-table"

export default function MachinesPage() {
  return (
    <>
      <PageHeader title="Machines" description="Your virtual machines: their state, hardware and network." />
      <VmsTable scope={clientVmScope} empty={<MachinesEmpty />} />
    </>
  )
}

import { PageHeader } from "@/components/layout/page-header"
import { MachinesEmpty } from "@/features/machines/machines-empty"

export default function MachinesPage() {
  return (
    <>
      <PageHeader title="Machines" description="Virtual machines across your hosts." />
      <MachinesEmpty />
    </>
  )
}

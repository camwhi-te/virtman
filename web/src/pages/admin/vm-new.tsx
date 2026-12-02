import { ChevronLeftIcon, ServerOffIcon } from "lucide-react"
import { Link, useNavigate, useSearchParams } from "react-router"

import { PageHeader } from "@/components/layout/page-header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "@/components/ui/toast"
import { useAdminHosts } from "@/features/admin/hosts/api"
import { useAdminUser } from "@/features/admin/users/api"
import { useCreateVm } from "@/features/admin/vms/api"
import { VmForm } from "@/features/admin/vms/vm-form"

export default function AdminNewVmPage() {
  const create = useCreateVm()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const hosts = useAdminHosts({ pageSize: 100, sort: "name", order: "asc", status: "enabled" })
  // From a user's page: the VM is for them.
  const ownerParam = searchParams.get("owner") ?? ""
  const owner = useAdminUser(ownerParam)

  const back = (
    <Link
      to="/admin/vms"
      className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ChevronLeftIcon className="size-4" aria-hidden="true" />
      VMs
    </Link>
  )
  const header = (
    <PageHeader
      title="New VM"
      description="A QEMU VM with one disk and one network card, made on the host's Proxmox node."
    />
  )

  if (hosts.isPending || (ownerParam && owner.isPending)) {
    return (
      <div role="status" aria-label="Loading hosts…">
        {back}
        {header}
        <Skeleton className="h-96 max-w-3xl" />
      </div>
    )
  }

  const items = hosts.data?.items ?? []
  if (!items.length) {
    return (
      <>
        {back}
        {header}
        <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ServerOffIcon />
            </EmptyMedia>
            <EmptyTitle>No enabled hosts</EmptyTitle>
            <EmptyDescription>Add a Proxmox host, or enable one, to make VMs on it.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button render={<Link to="/admin/hosts" />}>Go to hosts</Button>
          </EmptyContent>
        </Empty>
      </>
    )
  }

  const requested = searchParams.get("host")
  return (
    <>
      {back}
      {header}
      <Card className="max-w-3xl">
        <CardContent>
          <VmForm
            hosts={items}
            initialHostId={items.some((h) => h.id === requested) ? requested! : items[0].id}
            initialOwner={owner.data ? { id: owner.data.id, email: owner.data.email } : null}
            pending={create.isPending}
            error={create.error}
            submitLabel={create.isPending ? "Creating…" : "Create VM"}
            onSubmit={(values) =>
              create.mutate(
                values,
                {
                  onSuccess: ({ vm, startError }) => {
                    toast.add(
                      startError
                        ? { title: "VM created, but it didn't start", description: `${vm.name}: ${startError}`, type: "warning" }
                        : { title: "VM created", description: `${vm.name} (${vm.vmid}) on ${vm.hostName}, for ${vm.ownerEmail}.`, type: "success" }
                    )
                    void navigate(`/admin/vms/${vm.id}`, { replace: true })
                  },
                }
              )
            }
            footer={
              <Button variant="outline" render={<Link to="/admin/vms" />}>
                Cancel
              </Button>
            }
          />
        </CardContent>
      </Card>
    </>
  )
}

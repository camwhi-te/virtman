import { ChevronLeftIcon, MonitorOffIcon } from "lucide-react"
import { Link, useParams, useSearchParams } from "react-router"

import { SectionError } from "@/components/feedback/section-error"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useAdminVm } from "@/features/admin/vms/api"
import { VmActions } from "@/features/admin/vms/vm-actions"
import { VmStatusBadge } from "@/features/admin/vms/vm-badges"
import { VmLog } from "@/features/admin/vms/vm-log"
import { VmOverview } from "@/features/admin/vms/vm-overview"
import { ApiError } from "@/lib/api"

const TABS = ["overview", "history"] as const
type Tab = (typeof TABS)[number]

export default function AdminVmPage() {
  const { id = "" } = useParams()
  const vm = useAdminVm(id)
  const [searchParams, setSearchParams] = useSearchParams()
  const requested = searchParams.get("tab") as Tab | null
  const tab: Tab = requested && TABS.includes(requested) ? requested : "overview"

  const back = (
    <Link
      to="/admin/vms"
      className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ChevronLeftIcon className="size-4" aria-hidden="true" />
      VMs
    </Link>
  )

  if (vm.isPending) {
    return (
      <div role="status" aria-label="Loading VM…">
        {back}
        <Skeleton className="mb-2 h-8 w-72" />
        <Skeleton className="mb-8 h-5 w-40" />
        <Skeleton className="h-64" />
      </div>
    )
  }

  if (vm.isError) {
    const gone = vm.error instanceof ApiError && (vm.error.status === 404 || vm.error.status === 400)
    return (
      <>
        {back}
        {gone ? (
          <Empty className="border border-dashed">
            <title>VM not found – virtman</title>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MonitorOffIcon />
              </EmptyMedia>
              <EmptyTitle>This VM doesn't exist</EmptyTitle>
              <EmptyDescription>
                It may have been deleted, or a sync found it gone from its host.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button variant="outline" render={<Link to="/admin/vms" />}>
                Back to VMs
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <SectionError title="This VM couldn't be loaded" error={vm.error} onRetry={() => void vm.refetch()} />
        )}
      </>
    )
  }

  const v = vm.data
  return (
    <>
      <title>{`${v.name} – VMs – virtman`}</title>
      {back}
      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="truncate text-2xl font-semibold tracking-tight">{v.name}</h1>
          <p className="text-sm text-muted-foreground">
            <span translate="no" className="font-mono">VMID {v.vmid}</span> on{" "}
            <Link to={`/admin/hosts/${v.hostId}?tab=vms`} className="underline-offset-4 hover:underline">
              {v.hostName}
            </Link>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <VmStatusBadge status={v.status} />
            {v.template ? <Badge variant="secondary">Template</Badge> : null}
            {v.kvm ? null : <Badge variant="secondary">KVM off</Badge>}
            {v.onboot ? <Badge variant="secondary">Starts on boot</Badge> : null}
          </div>
        </div>
        <VmActions vm={v} />
      </div>

      <Tabs
        value={tab}
        onValueChange={(next) =>
          setSearchParams(
            (current) => {
              const params = new URLSearchParams(current)
              if (next === "overview") params.delete("tab")
              else params.set("tab", String(next))
              return params
            },
            { replace: true }
          )
        }
        className="gap-6"
      >
        <TabsList variant="line" className="w-full justify-start overflow-x-auto border-b">
          <TabsTrigger value="overview" className="flex-none">
            Overview
          </TabsTrigger>
          <TabsTrigger value="history" className="flex-none">
            History
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <VmOverview vm={v} />
        </TabsContent>
        <TabsContent value="history">
          <VmLog vmId={v.id} />
        </TabsContent>
      </Tabs>
    </>
  )
}

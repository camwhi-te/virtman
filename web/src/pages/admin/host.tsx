import { ChevronLeftIcon, ServerOffIcon } from "lucide-react"
import { Link, useParams, useSearchParams } from "react-router"

import { SectionError } from "@/components/feedback/section-error"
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
import { useAdminHost } from "@/features/admin/hosts/api"
import { HostActions } from "@/features/admin/hosts/host-actions"
import {
  EnabledBadge,
  HealthBadge,
  TagList,
} from "@/features/admin/hosts/host-badges"
import { HostLog } from "@/features/admin/hosts/host-log"
import { HostOverview } from "@/features/admin/hosts/host-overview"
import { HostNetwork } from "@/features/admin/hosts/network/host-network"
import { SyncNow } from "@/features/admin/vms/sync-now"
import { AdminVmsTable } from "@/features/admin/vms/admin-vms-table"
import { ApiError } from "@/lib/api"

const TABS = ["overview", "vms", "network", "history"] as const
type Tab = (typeof TABS)[number]

export default function AdminHostPage() {
  const { id = "" } = useParams()
  const host = useAdminHost(id)
  const [searchParams, setSearchParams] = useSearchParams()
  const requested = searchParams.get("tab") as Tab | null
  const tab: Tab =
    requested && TABS.includes(requested) ? requested : "overview"

  const back = (
    <Link
      to="/admin/hosts"
      className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ChevronLeftIcon className="size-4" aria-hidden="true" />
      Hosts
    </Link>
  )

  if (host.isPending) {
    return (
      <div role="status" aria-label="Loading host…">
        {back}
        <Skeleton className="mb-2 h-8 w-72" />
        <Skeleton className="mb-8 h-5 w-40" />
        <Skeleton className="h-64" />
      </div>
    )
  }

  if (host.isError) {
    const gone =
      host.error instanceof ApiError &&
      (host.error.status === 404 || host.error.status === 400)
    return (
      <>
        {back}
        {gone ? (
          <Empty className="border border-dashed">
            <title>Host not found – virtman</title>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ServerOffIcon />
              </EmptyMedia>
              <EmptyTitle>This host doesn't exist</EmptyTitle>
              <EmptyDescription>
                It may have been removed. Its history is still in the logs.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button variant="outline" render={<Link to="/admin/hosts" />}>
                Back to hosts
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <SectionError
            title="This host couldn't be loaded"
            error={host.error}
            onRetry={() => void host.refetch()}
          />
        )}
      </>
    )
  }

  const h = host.data

  return (
    <>
      <title>{`${h.name} – Hosts – virtman`}</title>
      {back}
      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="truncate text-2xl font-semibold tracking-tight">
            {h.name}
          </h1>
          <p translate="no" className="font-mono text-sm text-muted-foreground">
            {h.url.replace(/^https:\/\//, "")}
            {h.nodeName ? ` · node ${h.nodeName}` : ""}
            {h.pveVersion ? ` · PVE ${h.pveVersion}` : ""}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <HealthBadge host={h} />
            <EnabledBadge enabled={h.enabled} />
            {h.tags.length ? <TagList tags={h.tags} /> : null}
          </div>
        </div>
        <HostActions host={h} />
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
        <TabsList
          variant="line"
          className="w-full justify-start overflow-x-auto border-b"
        >
          <TabsTrigger value="overview" className="flex-none">
            Overview
          </TabsTrigger>
          <TabsTrigger value="vms" className="flex-none">
            VMs
          </TabsTrigger>
          <TabsTrigger value="network" className="flex-none">
            Network
          </TabsTrigger>
          <TabsTrigger value="history" className="flex-none">
            History
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <HostOverview host={h} />
        </TabsContent>
        <TabsContent value="vms">
          {/* Mounted only on this tab, so its first visit (not the page's) syncs a never-synced host. */}
          {tab === "vms" ? (
            <AdminVmsTable hostId={h.id} actions={h.enabled ? <SyncNow hostId={h.id} /> : null} />
          ) : null}
        </TabsContent>
        <TabsContent value="network">
          <HostNetwork hostId={h.id} />
        </TabsContent>
        <TabsContent value="history">
          <HostLog hostId={h.id} />
        </TabsContent>
      </Tabs>
    </>
  )
}

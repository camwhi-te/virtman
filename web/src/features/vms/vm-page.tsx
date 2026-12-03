import type { UseQueryResult } from "@tanstack/react-query"
import { ChevronLeftIcon, MonitorOffIcon, PauseCircleIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Link, useSearchParams } from "react-router"

import { SectionError } from "@/components/feedback/section-error"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
import { ApiError } from "@/lib/api"
import type { VmScope } from "./scope"
import type { Vm } from "./types"
import { VmStatusBadge } from "./vm-badges"

/**
 * One VM's page in either area: the back link, then loading, "doesn't
 * exist" (also someone else's VM in the client area) or a failed load, and
 * once the VM is here, `children` with it. Compose the rest from VmHeader,
 * VmTabs and the overview cards.
 */
export function VmPage<T extends Vm>({
  scope,
  query,
  children,
}: {
  scope: VmScope
  query: UseQueryResult<T>
  children: (vm: T) => ReactNode
}) {
  const back = (
    <Link
      to={scope.listPath}
      className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ChevronLeftIcon className="size-4" aria-hidden="true" />
      {scope.noun}
    </Link>
  )

  if (query.isPending) {
    return (
      <div role="status" aria-label="Loading VM…">
        {back}
        <Skeleton className="mb-2 h-8 w-72" />
        <Skeleton className="mb-8 h-5 w-40" />
        <Skeleton className="h-64" />
      </div>
    )
  }

  if (query.isError) {
    const gone = query.error instanceof ApiError && (query.error.status === 404 || query.error.status === 400)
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
              <EmptyDescription>It may have been deleted, or it's no longer here.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button variant="outline" render={<Link to={scope.listPath} />}>
                {`Back to ${scope.noun.toLowerCase()}`}
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <SectionError title="This VM couldn't be loaded" error={query.error} onRetry={() => void query.refetch()} />
        )}
      </>
    )
  }

  return (
    <>
      <title>{`${query.data.name} – ${scope.noun} – virtman`}</title>
      {back}
      {children(query.data)}
    </>
  )
}

/** The VM's name, a line under it (VMID, and where the area says it is), its state badges, and actions. */
export function VmHeader({
  vm,
  subtitle,
  badges,
  actions,
}: {
  vm: Vm
  /** After the VMID, e.g. " on pve1". */
  subtitle?: ReactNode
  /** Badges after the shared ones. */
  badges?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-2">
        <h1 className="truncate text-2xl font-semibold tracking-tight">{vm.name}</h1>
        <p className="text-sm text-muted-foreground">
          <span translate="no" className="font-mono">
            VMID {vm.vmid}
          </span>
          {subtitle}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <VmStatusBadge status={vm.status} />
          {vm.suspendedAt ? <Badge variant="destructive">Suspended</Badge> : null}
          {vm.template ? <Badge variant="secondary">Template</Badge> : null}
          {vm.kvm ? null : <Badge variant="secondary">KVM off</Badge>}
          {vm.onboot ? <Badge variant="secondary">Starts on boot</Badge> : null}
          {badges}
        </div>
      </div>
      {actions}
    </div>
  )
}

/**
 * Why a machine is switched off by billing, above its tabs. `action` is the
 * area's way out (the client area's "Pay now", for example).
 */
export function VmSuspendedAlert({ vm, action }: { vm: Vm; action?: ReactNode }) {
  if (!vm.suspendedAt) return null
  return (
    <Alert variant="destructive" className="mb-6">
      <PauseCircleIcon aria-hidden="true" />
      <AlertTitle>Suspended</AlertTitle>
      <AlertDescription>
        {vm.suspendReason === "cancelled"
          ? "Its subscription was cancelled, so it's switched off and will be deleted."
          : "Its last payment didn't go through, so it's switched off. Paying restores it; unpaid, it's deleted after a grace period."}
        {action ? <div className="mt-2">{action}</div> : null}
      </AlertDescription>
    </Alert>
  )
}

export interface VmTab {
  value: string
  label: ReactNode
  content: ReactNode
}

/** Tabs kept in the URL (`?tab=`); the first is the default and leaves the URL clean. */
export function VmTabs({ tabs }: { tabs: VmTab[] }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const requested = searchParams.get("tab")
  const first = tabs[0].value
  const tab = tabs.some((t) => t.value === requested) ? requested! : first

  // One tab needs no tab bar.
  if (tabs.length === 1) return <>{tabs[0].content}</>

  return (
    <Tabs
      value={tab}
      onValueChange={(next) =>
        setSearchParams(
          (current) => {
            const params = new URLSearchParams(current)
            if (next === first) params.delete("tab")
            else params.set("tab", String(next))
            return params
          },
          { replace: true }
        )
      }
      className="gap-6"
    >
      <TabsList variant="line" className="w-full justify-start overflow-x-auto border-b">
        {tabs.map((t) => (
          <TabsTrigger key={t.value} value={t.value} className="flex-none">
            {t.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((t) => (
        <TabsContent key={t.value} value={t.value}>
          {t.content}
        </TabsContent>
      ))}
    </Tabs>
  )
}

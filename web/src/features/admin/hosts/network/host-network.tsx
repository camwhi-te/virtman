import { NetworkIcon, TriangleAlertIcon } from "lucide-react"
import { useEffect } from "react"

import { SectionError } from "@/components/feedback/section-error"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useListParams } from "@/lib/list-params"
import { describeAdminError } from "../../describe-error"
import { IP_FILTERS, IP_SORTS, useHostNetwork, useScanNetwork } from "./api"
import { Blueprint } from "./blueprint"
import { IpPools } from "./ip-pools"
import { IpTable } from "./ip-table"

/**
 * The Network tab: how the node's bridges, subnets and guests fit together,
 * as last read from Proxmox, then every address with its status. Virtman
 * only reads the network; reserving an address or noting it is its own record.
 */
export function HostNetwork({ hostId }: { hostId: string }) {
  const network = useHostNetwork(hostId)
  const scan = useScanNetwork(hostId)
  const list = useListParams({
    sorts: IP_SORTS,
    defaultSort: "address",
    defaultOrder: "asc",
    filters: IP_FILTERS,
    prefix: "ip.",
  })

  // Never scanned: read it now rather than show an empty tab.
  const neverScanned = network.isSuccess && network.data === null
  const { mutate, isIdle } = scan
  useEffect(() => {
    if (neverScanned && isIdle) mutate()
  }, [neverScanned, isIdle, mutate])

  const rescan = () =>
    scan.mutate(undefined, {
      onSuccess: (n) =>
        toast.add({
          title: "Network read",
          description: `${n.subnets.length} subnet${n.subnets.length === 1 ? "" : "s"}, ${n.guests.length} guest${n.guests.length === 1 ? "" : "s"}.`,
          type: "success",
        }),
      onError: (error) =>
        toast.add({
          title: "Couldn't read the network",
          description: describeAdminError(error, "host"),
          type: "error",
        }),
    })

  if (network.isError) {
    return (
      <SectionError
        title="The network couldn't be loaded"
        error={network.error}
        onRetry={() => void network.refetch()}
      />
    )
  }

  if (network.isPending || (network.data === null && !scan.isError)) {
    return (
      <div
        role="status"
        aria-label="Reading the node's network…"
        className="flex flex-col gap-4"
      >
        {network.data === null ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner /> Reading the network from Proxmox…
          </p>
        ) : null}
        <Skeleton className="h-16" />
        <Skeleton className="ml-12 h-48" />
        <Skeleton className="ml-12 h-48" />
      </div>
    )
  }

  if (!network.data) {
    return (
      <Empty className="border border-dashed">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <NetworkIcon />
          </EmptyMedia>
          <EmptyTitle>The network couldn't be read</EmptyTitle>
          <EmptyDescription>
            {describeAdminError(scan.error, "host")}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={rescan} disabled={scan.isPending}>
            {scan.isPending ? <Spinner data-icon="inline-start" /> : null}
            Try again
          </Button>
        </EmptyContent>
      </Empty>
    )
  }

  const net = network.data
  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-4">
        {net.warnings.length ? (
          <Alert>
            <TriangleAlertIcon />
            <AlertTitle>
              {net.warnings.length} thing{net.warnings.length === 1 ? "" : "s"}{" "}
              to check
            </AlertTitle>
            <AlertDescription>
              <ul className="list-disc pl-4">
                {net.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        ) : null}
        <Blueprint
          network={net}
          scanning={scan.isPending}
          onRescan={rescan}
          selectedSubnet={list.params.filters.subnet}
          onSelectSubnet={(cidr) => list.setFilter("subnet", cidr)}
        />
      </div>
      <IpPools hostId={hostId} network={net} />
      <section aria-labelledby="ip-heading" className="flex flex-col gap-4">
        <div>
          <h2 id="ip-heading" className="text-lg font-semibold">
            Addresses
          </h2>
          <p className="text-sm text-muted-foreground">
            Reserve an address or leave a note on it. Click a subnet above to
            list only its addresses.
          </p>
        </div>
        <IpTable hostId={hostId} network={net} list={list} />
      </section>
    </div>
  )
}

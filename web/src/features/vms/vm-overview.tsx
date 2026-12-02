import type { ReactNode } from "react"

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { formatDateTime, timeAgo } from "@/lib/format"
import { OSTYPES, type Vm } from "./types"
import { describeNic, formatCpu, formatMib, formatUptime } from "./vm-badges"

/**
 * The overview tab's layout. With `main` (the admin area's settings form) it
 * takes the wider left column and the cards stack on the right; without, the
 * cards share a grid.
 */
export function VmOverviewGrid({ main, children }: { main?: ReactNode; children: ReactNode }) {
  if (!main) return <div className="grid items-start gap-6 md:grid-cols-2">{children}</div>
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      {main}
      <div className="flex flex-col gap-6">{children}</div>
    </div>
  )
}

/** Label–value rows for a card. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Uptime, CPU and memory in use, as of the last sync. */
export function VmRuntimeCard({ vm }: { vm: Vm }) {
  const running = vm.status === "running"
  return (
    <Card>
      <CardHeader>
        <CardTitle>Now</CardTitle>
        <CardDescription>
          As of the last sync,{" "}
          <time dateTime={vm.lastSyncedAt} title={formatDateTime(vm.lastSyncedAt)}>
            {timeAgo(vm.lastSyncedAt)}
          </time>
          .
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Facts
          rows={[
            ["Uptime", formatUptime(vm.uptime)],
            ["CPU", running ? `${Math.round(vm.cpuUsage * 100)}% of ${formatCpu(vm)}` : "—"],
            ["Memory", running ? `${formatMib(vm.memoryUsedMib)} of ${formatMib(vm.memoryMib)}` : "—"],
          ]}
        />
      </CardContent>
    </Card>
  )
}

export function VmHardwareCard({ vm }: { vm: Vm }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Hardware</CardTitle>
      </CardHeader>
      <CardContent>
        <Facts
          rows={[
            ["CPU", formatCpu(vm)],
            ["Memory", formatMib(vm.memoryMib)],
            [
              "Disk",
              vm.bootDisk ? (
                <span translate="no" className="font-mono text-xs">
                  {vm.bootDisk} · {formatMib(vm.diskMib)}
                  {vm.storage ? ` on ${vm.storage}` : null}
                </span>
              ) : (
                "none"
              ),
            ],
            ["CD/DVD", vm.iso ? <span className="font-mono text-xs">{vm.iso}</span> : "none"],
            [
              "Network",
              vm.nics.length ? (
                <ul translate="no" className="flex flex-col gap-0.5 font-mono text-xs">
                  {vm.nics.map((n) => (
                    <li key={n.id}>
                      {n.id}: {describeNic(n)}
                      {n.mac ? <span className="text-muted-foreground"> · {n.mac}</span> : null}
                    </li>
                  ))}
                </ul>
              ) : (
                "none"
              ),
            ],
            ["Guest OS", OSTYPES.find((o) => o.value === vm.ostype)?.label ?? vm.ostype ?? "—"],
            ["KVM", vm.kvm ? "on" : "off (software emulation)"],
            ["Cloud-init", vm.cloudInit ? "drive attached" : "no drive"],
          ]}
        />
      </CardContent>
    </Card>
  )
}

/** When virtman first saw the VM and when it last changed; an area puts its own rows first (host, owner). */
export function VmRecordCard({ vm, rows = [] }: { vm: Vm; rows?: [string, ReactNode][] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Record</CardTitle>
      </CardHeader>
      <CardContent>
        <Facts
          rows={[
            ...rows,
            ["Known since", <time key="c" dateTime={vm.createdAt}>{formatDateTime(vm.createdAt)}</time>],
            ["Last changed", <time key="u" dateTime={vm.updatedAt}>{formatDateTime(vm.updatedAt)}</time>],
          ]}
        />
      </CardContent>
    </Card>
  )
}

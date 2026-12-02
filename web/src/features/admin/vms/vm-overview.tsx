import type { ReactNode } from "react"
import { Link } from "react-router"

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { toast } from "@/components/ui/toast"
import { formatDateTime, timeAgo } from "@/lib/format"
import { OSTYPES, useUpdateVm, type Vm, type VmChanges } from "./api"
import { describeNic, formatCpu, formatMib, formatUptime } from "./vm-badges"
import { VmForm, type VmFormValues } from "./vm-form"

const PENDING_LABELS: Record<string, string> = {
  cores: "cores",
  sockets: "sockets",
  memory: "memory",
  kvm: "KVM",
  ostype: "guest OS",
  agent: "guest agent",
}

export function VmOverview({ vm }: { vm: Vm }) {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      {/* Keyed by updatedAt: a saved change (or one a sync found) resets the form. */}
      <SettingsCard key={vm.updatedAt} vm={vm} />
      <div className="flex flex-col gap-6">
        <RuntimeCard vm={vm} />
        <HardwareCard vm={vm} />
        <RecordCard vm={vm} />
      </div>
    </div>
  )
}

/** Only what differs from the VM is sent. */
function changesFrom(vm: Vm, values: VmFormValues): VmChanges {
  const nic = vm.nics[0]
  const changes: VmChanges = {}
  if (values.name !== vm.name) changes.name = values.name
  if (values.cores !== vm.cores) changes.cores = values.cores
  if (values.sockets !== vm.sockets) changes.sockets = values.sockets
  if (values.memoryMib !== vm.memoryMib) changes.memoryMib = values.memoryMib
  if (values.diskGib * 1024 > vm.diskMib && values.diskGib !== Math.ceil(vm.diskMib / 1024)) changes.diskGib = values.diskGib
  if (values.ostype !== vm.ostype) changes.ostype = values.ostype
  if (values.kvm !== vm.kvm) changes.kvm = values.kvm
  if (values.onboot !== vm.onboot) changes.onboot = values.onboot
  if (values.agent !== vm.agent) changes.agent = values.agent
  if (values.iso !== vm.iso) changes.iso = values.iso
  if (values.description !== vm.description) changes.description = values.description ?? ""
  if (values.bridge !== nic?.bridge) changes.bridge = values.bridge
  if (values.vlan !== (nic?.vlan ?? null)) changes.vlan = values.vlan
  const ipMode = nic?.ipv4 ? "static" : nic?.dhcp ? "dhcp" : "none"
  if (
    values.ipMode !== ipMode ||
    (values.ipMode === "static" && (values.ipv4 !== nic?.ipv4 || values.gateway !== (nic?.gateway ?? null)))
  ) {
    changes.ipMode = values.ipMode
    if (values.ipMode === "static") {
      changes.ipv4 = values.ipv4
      changes.gateway = values.gateway
    }
  }
  return changes
}

function SettingsCard({ vm }: { vm: Vm }) {
  const update = useUpdateVm(vm.id)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Settings</CardTitle>
        <CardDescription>
          Saved to Proxmox. On a running VM, CPU and memory changes apply after it restarts.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <VmForm
          vm={vm}
          pending={update.isPending}
          error={update.error}
          submitLabel="Save changes"
          onSubmit={(values) => {
            const changes = changesFrom(vm, values)
            if (!Object.keys(changes).length) {
              toast.add({ title: "Nothing to save", description: "No setting was changed." })
              return
            }
            update.mutate(changes, {
              onSuccess: ({ pending }) =>
                toast.add({
                  title: "Changes saved",
                  description: pending.length
                    ? `Some changes apply after ${vm.name} restarts: ${pending.map((k) => PENDING_LABELS[k] ?? k).join(", ")}.`
                    : vm.name,
                  type: pending.length ? "warning" : "success",
                }),
            })
          }}
        />
      </CardContent>
    </Card>
  )
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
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

function RuntimeCard({ vm }: { vm: Vm }) {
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

function HardwareCard({ vm }: { vm: Vm }) {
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
                  {vm.bootDisk} · {formatMib(vm.diskMib)} on {vm.storage}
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

function RecordCard({ vm }: { vm: Vm }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Record</CardTitle>
      </CardHeader>
      <CardContent>
        <Facts
          rows={[
            [
              "Host",
              <Link key="h" to={`/admin/hosts/${vm.hostId}?tab=vms`} className="underline-offset-4 hover:underline">
                {vm.hostName}
              </Link>,
            ],
            ["Known since", <time key="c" dateTime={vm.createdAt}>{formatDateTime(vm.createdAt)}</time>],
            ["Last changed", <time key="u" dateTime={vm.updatedAt}>{formatDateTime(vm.updatedAt)}</time>],
          ]}
        />
      </CardContent>
    </Card>
  )
}

import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import type { Vm, VmNic } from "./types"

const STATUS: Record<string, { label: string; lamp: string }> = {
  running: { label: "Running", lamp: "bg-online" },
  stopped: { label: "Stopped", lamp: "bg-offline" },
  paused: { label: "Paused", lamp: "bg-signal" },
  suspended: { label: "Suspended", lamp: "bg-signal" },
}

/** The VM's power state as a lamp: green running, grey stopped, amber anything in between. */
export function VmStatusBadge({ status }: { status: string }) {
  const { label, lamp } = STATUS[status] ?? {
    label: status.charAt(0).toUpperCase() + status.slice(1),
    lamp: "bg-signal",
  }
  return (
    <Badge variant="outline" className="gap-1.5">
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", lamp)} />
      {label}
    </Badge>
  )
}

/** "512 MiB", "2 GiB", "1.5 GiB". */
export function formatMib(mib: number): string {
  if (mib < 1024) return `${mib} MiB`
  const gib = mib / 1024
  return `${Number.isInteger(gib) ? gib : gib.toFixed(1)} GiB`
}

/** "3d 4h", "2h 5m", "45s"; "—" when stopped. */
export function formatUptime(seconds: number): string {
  if (!seconds) return "—"
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (d) return `${d}d ${h}h`
  if (h) return `${h}h ${m}m`
  if (m) return `${m}m`
  return `${seconds}s`
}

/** "2 vCPU" or "2 × 2 vCPU" with sockets. */
export function formatCpu(vm: Pick<Vm, "cores" | "sockets">): string {
  return vm.sockets > 1
    ? `${vm.sockets} × ${vm.cores} vCPU`
    : `${vm.cores} vCPU`
}

/** A NIC in one line: "vmbr1 · VLAN 20 · 203.0.113.10/28". */
export function describeNic(nic: VmNic): string {
  const address = nic.ipv4 ?? (nic.dhcp ? "DHCP" : null)
  return [nic.bridge ?? "no bridge", nic.vlan ? `VLAN ${nic.vlan}` : null, address]
    .filter(Boolean)
    .join(" · ")
}

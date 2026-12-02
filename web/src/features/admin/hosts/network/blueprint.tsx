import { CableIcon, NetworkIcon, RefreshCwIcon, ServerIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { formatDateTime, timeAgo } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { Guest, GuestNic, HostNetwork, NetInterface, Subnet } from "./api"

const BRIDGE_TYPES = new Set(["bridge", "OVSBridge"])

const guestLabel = (g: Pick<Guest, "type" | "vmid">) =>
  `${g.type === "qemu" ? "VM" : "CT"} ${g.vmid}`

/**
 * The node's network as a tree: the node, then each bridge (or addressed
 * interface) hanging off it with its subnets and the guests plugged into it.
 * Physical ports and bonds without addresses are listed as uplinks.
 */
export function Blueprint({
  network,
  scanning,
  onRescan,
  selectedSubnet,
  onSelectSubnet,
}: {
  network: HostNetwork
  scanning: boolean
  onRescan: () => void
  selectedSubnet?: string
  onSelectSubnet: (cidr: string | undefined) => void
}) {
  const shown = network.interfaces.filter(
    (i) =>
      BRIDGE_TYPES.has(i.type) ||
      i.cidr ||
      network.subnets.some((s) => s.interface === i.name) ||
      network.guests.some((g) => g.nics.some((n) => n.bridge === i.name))
  )
  const uplinks = network.interfaces.filter((i) => !shown.includes(i))
  const known = new Set(network.interfaces.map((i) => i.name))
  const strayGuests = network.guests.flatMap((g) =>
    g.nics
      .filter((n) => !n.bridge || !known.has(n.bridge))
      .map((nic) => ({ guest: g, nic }))
  )
  const straySubnets = network.subnets.filter(
    (s) => !s.interface || !known.has(s.interface)
  )

  return (
    <section aria-label="Network blueprint" className="flex flex-col">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-panel px-4 py-3 text-panel-foreground">
        <ServerIcon className="size-5 text-panel-muted" aria-hidden="true" />
        <div className="flex min-w-0 flex-col">
          <span className="font-mono text-sm font-semibold" translate="no">
            {network.node}
          </span>
          <span className="text-xs text-panel-muted">
            Read from Proxmox{" "}
            <time
              dateTime={network.scannedAt}
              title={formatDateTime(network.scannedAt)}
            >
              {timeAgo(network.scannedAt)}
            </time>
          </span>
        </div>
        {uplinks.length ? (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-panel-muted">Ports</span>
            {uplinks.map((i) => (
              <span
                key={i.name}
                translate="no"
                title={[
                  i.type,
                  i.ports.length ? `slaves ${i.ports.join(" ")}` : null,
                  i.active ? null : "inactive",
                ]
                  .filter(Boolean)
                  .join(", ")}
                className={cn(
                  "inline-flex items-center gap-1 rounded-sm border border-panel-line px-1.5 py-0.5 font-mono",
                  !i.active && "opacity-60"
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 rounded-full",
                    i.active ? "bg-online" : "bg-offline"
                  )}
                />
                {i.name}
              </span>
            ))}
          </div>
        ) : null}
        <Button
          size="sm"
          variant="secondary"
          className="ml-auto"
          onClick={onRescan}
          disabled={scanning}
          aria-busy={scanning || undefined}
        >
          {scanning ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <RefreshCwIcon data-icon="inline-start" />
          )}
          Rescan
        </Button>
      </div>

      {/* The trunk: each interface branches off it. */}
      <ol className="ml-5 flex flex-col gap-4 border-l-2 border-dashed border-border pt-4 pl-5 sm:ml-7 sm:pl-7">
        {shown.map((i) => (
          <Branch key={i.name}>
            <InterfaceCard
              iface={i}
              subnets={network.subnets.filter((s) => s.interface === i.name)}
              nics={network.guests.flatMap((g) =>
                g.nics
                  .filter((n) => n.bridge === i.name)
                  .map((nic) => ({ guest: g, nic }))
              )}
              selectedSubnet={selectedSubnet}
              onSelectSubnet={onSelectSubnet}
            />
          </Branch>
        ))}
        {straySubnets.length || strayGuests.length ? (
          <Branch>
            <Card
              title="Elsewhere"
              subtitle="Subnets and guest NICs not on one of the node's interfaces"
              icon={<NetworkIcon className="size-4" aria-hidden="true" />}
              subnets={straySubnets}
              nics={strayGuests}
              selectedSubnet={selectedSubnet}
              onSelectSubnet={onSelectSubnet}
            />
          </Branch>
        ) : null}
        {!shown.length && !straySubnets.length ? (
          <Branch>
            <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
              Proxmox reports no bridges or addressed interfaces on this node,
              so there are no subnets to show.
            </p>
          </Branch>
        ) : null}
      </ol>
    </section>
  )
}

function Branch({ children }: { children: React.ReactNode }) {
  return (
    <li className="relative before:absolute before:top-6 before:-left-5 before:w-5 before:border-t-2 before:border-dashed before:border-border sm:before:-left-7 sm:before:w-7">
      {children}
    </li>
  )
}

function InterfaceCard({
  iface,
  ...rest
}: {
  iface: NetInterface
  subnets: Subnet[]
  nics: { guest: Guest; nic: GuestNic }[]
  selectedSubnet?: string
  onSelectSubnet: (cidr: string | undefined) => void
}) {
  const facts = [
    BRIDGE_TYPES.has(iface.type)
      ? iface.ports.length
        ? `uplink ${iface.ports.join(", ")}`
        : "internal, no uplink"
      : iface.type,
    iface.vlanAware ? "VLAN-aware" : null,
    iface.vlanId !== null
      ? `VLAN ${iface.vlanId}${iface.vlanRawDevice ? ` on ${iface.vlanRawDevice}` : ""}`
      : null,
  ].filter(Boolean)
  return (
    <Card
      title={iface.name}
      mono
      badge={!iface.active ? <Badge variant="secondary">Inactive</Badge> : null}
      subtitle={[facts.join(" · "), iface.comments].filter(Boolean).join(" — ")}
      icon={
        BRIDGE_TYPES.has(iface.type) ? (
          <NetworkIcon className="size-4" aria-hidden="true" />
        ) : (
          <CableIcon className="size-4" aria-hidden="true" />
        )
      }
      {...rest}
    />
  )
}

function Card({
  title,
  mono,
  badge,
  subtitle,
  icon,
  subnets,
  nics,
  selectedSubnet,
  onSelectSubnet,
}: {
  title: string
  mono?: boolean
  badge?: React.ReactNode
  subtitle?: string
  icon: React.ReactNode
  subnets: Subnet[]
  nics: { guest: Guest; nic: GuestNic }[]
  selectedSubnet?: string
  onSelectSubnet: (cidr: string | undefined) => void
}) {
  return (
    <div className="rounded-lg border bg-card">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-3">
        <span className="text-muted-foreground">{icon}</span>
        <h3
          className={cn("text-sm font-semibold", mono && "font-mono")}
          translate={mono ? "no" : undefined}
        >
          {title}
        </h3>
        {badge}
        {subtitle ? (
          <p className="text-xs text-muted-foreground">{subtitle}</p>
        ) : null}
      </div>
      <div className="grid gap-4 p-4 lg:grid-cols-2">
        <div className="flex flex-col gap-2">
          <h4 className="font-mono text-[0.6875rem] tracking-wider text-muted-foreground uppercase">
            Subnets
          </h4>
          {subnets.length ? (
            subnets.map((s) => (
              <SubnetBlock
                key={s.cidr}
                subnet={s}
                selected={selectedSubnet === s.cidr}
                onSelect={() =>
                  onSelectSubnet(selectedSubnet === s.cidr ? undefined : s.cidr)
                }
              />
            ))
          ) : (
            <p className="text-sm text-muted-foreground">
              No IPv4 subnet seen here.
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <h4 className="font-mono text-[0.6875rem] tracking-wider text-muted-foreground uppercase">
            Guests <span className="tabular-nums">({nics.length})</span>
          </h4>
          {nics.length ? (
            <ul className="flex flex-col divide-y rounded-md border">
              {nics.map(({ guest, nic }) => (
                <GuestRow
                  key={`${guest.type}${guest.vmid}-${nic.id}`}
                  guest={guest}
                  nic={nic}
                />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              No guest NICs on it.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

function SubnetBlock({
  subnet,
  selected,
  onSelect,
}: {
  subnet: Subnet
  selected: boolean
  onSelect: () => void
}) {
  const pct = (n: number) => `${subnet.usable ? (n / subnet.usable) * 100 : 0}%`
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "flex flex-col gap-2 rounded-md border p-3 text-left transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        selected && "border-primary bg-muted/60"
      )}
    >
      <span className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm font-semibold" translate="no">
          {subnet.cidr}
        </span>
        {subnet.conflicts ? (
          <Badge variant="destructive">
            {subnet.conflicts} conflict{subnet.conflicts === 1 ? "" : "s"}
          </Badge>
        ) : null}
      </span>
      <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        <span>
          gw{" "}
          <span className="font-mono text-foreground" translate="no">
            {subnet.gateway ?? "unknown"}
          </span>
        </span>
        {subnet.hostAddress ? (
          <span>
            node{" "}
            <span className="font-mono text-foreground" translate="no">
              {subnet.hostAddress}
            </span>
          </span>
        ) : (
          <span title="The node has no address here: this subnet was worked out from its guests' addresses.">
            seen via guests
          </span>
        )}
      </span>
      <span
        className="flex h-2 w-full overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={`${subnet.used} used, ${subnet.reserved} reserved, ${subnet.free} free of ${subnet.usable}`}
      >
        <span className="bg-primary" style={{ width: pct(subnet.used) }} />
        <span className="bg-signal" style={{ width: pct(subnet.reserved) }} />
      </span>
      <span className="flex flex-wrap gap-x-3 text-xs tabular-nums">
        <Legend className="bg-primary" label={`${subnet.used} used`} />
        <Legend className="bg-signal" label={`${subnet.reserved} reserved`} />
        <Legend
          className="bg-muted-foreground/30"
          label={`${subnet.free} free`}
        />
        <span className="text-muted-foreground">of {subnet.usable}</span>
      </span>
    </button>
  )
}

function Legend({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span aria-hidden="true" className={cn("size-2 rounded-sm", className)} />
      {label}
    </span>
  )
}

function GuestRow({ guest, nic }: { guest: Guest; nic: GuestNic }) {
  const running = guest.status === "running"
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
      <span className="inline-flex items-center gap-1.5" title={guest.status}>
        <span
          aria-hidden="true"
          className={cn(
            "size-1.5 rounded-full",
            running ? "bg-online" : "bg-offline"
          )}
        />
        <span className="font-mono text-xs" translate="no">
          {guestLabel(guest)}
        </span>
      </span>
      <span className="min-w-0 truncate font-medium">{guest.name ?? "—"}</span>
      <span className="font-mono text-xs text-muted-foreground" translate="no">
        {nic.id}
        {nic.vlan !== null ? ` · vlan ${nic.vlan}` : ""}
      </span>
      <span className="ml-auto flex flex-wrap gap-1">
        {nic.addresses.map((a) => (
          <Badge
            key={a.address}
            variant="outline"
            className="font-mono"
            title={
              a.source === "runtime"
                ? "Reported by the running guest"
                : "From the guest's config"
            }
          >
            {a.address.split("/")[0]}
            {a.source === "runtime" ? (
              <span className="text-online">●</span>
            ) : null}
          </Badge>
        ))}
        {!nic.addresses.length ? (
          <span className="text-xs text-muted-foreground">
            {nic.dhcp ? "DHCP" : "no IPv4 known"}
          </span>
        ) : null}
      </span>
    </li>
  )
}

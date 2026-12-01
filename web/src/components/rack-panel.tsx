import type { CSSProperties } from "react"

import { cn } from "@/lib/utils"

type Lamp = "online" | "signal" | "offline"

interface Unit {
  label: string
  /** Height in rack units. */
  size: 1 | 2
  lamps: Lamp[]
  /** Front detail: drive bays or switch ports. */
  detail?: { kind: "bays" | "ports"; count: number }
}

// Decorative: a small cluster, powering on once when the page loads.
const UNITS: Unit[] = [
  { label: "sw-core", size: 1, lamps: ["online"], detail: { kind: "ports", count: 16 } },
  { label: "hv-01", size: 2, lamps: ["online", "online", "online"] },
  { label: "hv-02", size: 2, lamps: ["online", "online", "signal"] },
  { label: "hv-03", size: 2, lamps: ["online", "offline", "offline"] },
  { label: "stor-01", size: 2, lamps: ["online", "online"], detail: { kind: "bays", count: 8 } },
  { label: "hv-04", size: 1, lamps: ["offline", "offline"] },
]

const lampColor: Record<Lamp, string> = {
  online: "var(--online)",
  signal: "var(--signal)",
  offline: "var(--offline)",
}

function LampDot({ state, index }: { state: Lamp; index: number }) {
  return (
    <span
      className="rack-lamp size-1.5 rounded-full"
      style={{ "--lamp": lampColor[state], "--i": index } as CSSProperties}
    />
  )
}

function Screw() {
  return <span className="size-1.5 rounded-full bg-panel-line" />
}

function RackUnit({ unit, order }: { unit: Unit; order: number }) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-sm border border-panel-line px-3",
        unit.size === 2 ? "h-16" : "h-9"
      )}
    >
      <div className="flex h-full flex-col justify-around py-1.5">
        <Screw />
        {unit.size === 2 ? <Screw /> : null}
      </div>
      <span translate="no" className="w-14 font-mono text-[0.6875rem] text-panel-muted">{unit.label}</span>
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {unit.detail?.kind === "ports"
          ? Array.from({ length: unit.detail.count }, (_, i) => (
              <span key={i} className="h-2.5 w-2 rounded-[1px] border border-panel-line" />
            ))
          : null}
        {unit.detail?.kind === "bays"
          ? Array.from({ length: unit.detail.count }, (_, i) => (
              <span key={i} className="h-10 w-3 rounded-[2px] border border-panel-line" />
            ))
          : null}
        {unit.detail ? null : <span className="h-px flex-1 bg-panel-line/60" />}
      </div>
      <div className="flex items-center gap-1.5">
        {unit.lamps.map((lamp, i) => (
          <LampDot key={i} state={lamp} index={order * 3 + i} />
        ))}
      </div>
      <div className="flex h-full flex-col justify-around py-1.5">
        <Screw />
        {unit.size === 2 ? <Screw /> : null}
      </div>
    </div>
  )
}

/** The rack illustration beside the auth forms. Purely decorative. */
export function RackPanel({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn("flex w-full max-w-md flex-col gap-1.5", className)}>
      {UNITS.map((unit, i) => (
        <RackUnit key={unit.label} unit={unit} order={i} />
      ))}
    </div>
  )
}

/** One rack unit's worth of lamps: the panel on small screens. */
export function RackStrip({ className }: { className?: string }) {
  const lamps = UNITS.flatMap((u) => u.lamps)
  return (
    <div
      aria-hidden="true"
      className={cn("flex h-3 items-center gap-1.5 bg-panel px-4", className)}
    >
      {lamps.map((lamp, i) => (
        <LampDot key={i} state={lamp} index={i} />
      ))}
    </div>
  )
}

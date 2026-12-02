import { Link } from "react-router"

import { Badge } from "@/components/ui/badge"
import { formatDateTime } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { Host } from "./api"

type Health = "ok" | "failing" | "unchecked"

export function hostHealth(
  host: Pick<Host, "lastCheckAt" | "lastCheckOk">
): Health {
  if (!host.lastCheckAt) return "unchecked"
  return host.lastCheckOk ? "ok" : "failing"
}

const HEALTH: Record<Health, { label: string; lamp: string }> = {
  ok: { label: "Connected", lamp: "bg-online" },
  failing: { label: "Failing", lamp: "bg-destructive" },
  unchecked: { label: "Not checked", lamp: "bg-offline" },
}

/** The last connection check, as a lamp: green connected, red failing, grey never checked. */
export function HealthBadge({
  host,
}: {
  host: Pick<Host, "lastCheckAt" | "lastCheckOk" | "lastCheckError">
}) {
  const health = hostHealth(host)
  const { label, lamp } = HEALTH[health]
  const title =
    health === "unchecked"
      ? undefined
      : `${health === "failing" ? `${host.lastCheckError ?? "Failed"} · ` : ""}checked ${formatDateTime(host.lastCheckAt!)}`
  return (
    <Badge
      variant={health === "failing" ? "destructive" : "outline"}
      className="gap-1.5"
      title={title}
    >
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", lamp)} />
      {label}
    </Badge>
  )
}

export function EnabledBadge({ enabled }: { enabled: boolean }) {
  return (
    <Badge variant={enabled ? "outline" : "secondary"} className="gap-1.5">
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 rounded-full",
          enabled ? "bg-online" : "bg-offline"
        )}
      />
      {enabled ? "Enabled" : "Disabled"}
    </Badge>
  )
}

/** A host's tags; each links to the hosts list filtered by it. */
export function TagList({
  tags,
  linked = true,
}: {
  tags: string[]
  linked?: boolean
}) {
  if (!tags.length) return <span className="text-muted-foreground">—</span>
  return (
    <span className="flex flex-wrap gap-1">
      {tags.map((tag) =>
        linked ? (
          <Badge
            key={tag}
            variant="secondary"
            className="font-mono"
            render={<Link to={`/admin/hosts?tag=${encodeURIComponent(tag)}`} />}
          >
            {tag}
          </Badge>
        ) : (
          <Badge key={tag} variant="secondary" className="font-mono">
            {tag}
          </Badge>
        )
      )}
    </span>
  )
}

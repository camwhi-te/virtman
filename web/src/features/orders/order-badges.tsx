import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { ORDER_STATUSES, type OrderStatus } from "./types"

const LAMP: Record<OrderStatus, string> = {
  checkout: "bg-signal",
  paid: "bg-signal",
  provisioning: "bg-signal animate-pulse",
  active: "bg-online",
  failed: "bg-destructive",
  suspended: "bg-destructive",
  terminated: "bg-offline",
  cancelled: "bg-offline",
  expired: "bg-offline",
}

/** An order's state as a lamp: green active, amber on its way, red needing attention, grey over. */
export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const label = ORDER_STATUSES.find((s) => s.value === status)?.label ?? status
  return (
    <Badge variant="outline" className="gap-1.5">
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", LAMP[status] ?? "bg-signal")} />
      {label}
    </Badge>
  )
}

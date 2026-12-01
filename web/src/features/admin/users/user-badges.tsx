import { ShieldIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import type { User } from "@/features/auth/api"

export function RoleBadge({ role }: { role: User["role"] }) {
  return role === "admin" ? (
    <Badge className="gap-1">
      <ShieldIcon aria-hidden="true" />
      Admin
    </Badge>
  ) : (
    <Badge variant="outline">User</Badge>
  )
}

/** A lamp, like the rack's: green for active, grey for disabled. */
export function StatusBadge({ disabledAt }: { disabledAt: string | null }) {
  return (
    <Badge variant={disabledAt ? "secondary" : "outline"} className="gap-1.5">
      <span
        aria-hidden="true"
        className={disabledAt ? "size-1.5 rounded-full bg-offline" : "size-1.5 rounded-full bg-online"}
      />
      {disabledAt ? "Disabled" : "Active"}
    </Badge>
  )
}

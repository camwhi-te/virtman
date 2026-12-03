import { Link } from "react-router"

import type { Column } from "@/components/data-table/data-table"
import type { AdminOrder } from "./records-api"

/** The admin area's order columns: who ordered, and where it went. */
export const ADMIN_ORDER_COLUMNS: Column<AdminOrder, string>[] = [
  {
    id: "user",
    header: "Customer",
    cell: (o) =>
      o.userId ? (
        <Link to={`/admin/users/${o.userId}`} className="underline-offset-4 hover:underline">
          {o.userEmail ?? "User"}
        </Link>
      ) : (
        <span className="text-muted-foreground">Deleted user</span>
      ),
  },
  {
    id: "host",
    header: "Host",
    cell: (o) =>
      o.hostId ? (
        <Link to={`/admin/hosts/${o.hostId}`} className="underline-offset-4 hover:underline">
          {o.hostName}
        </Link>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
]

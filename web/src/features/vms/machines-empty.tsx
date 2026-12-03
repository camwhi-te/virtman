import { ServerIcon } from "lucide-react"
import { Link } from "react-router"

import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"

/** The client area's list before the user has any machines. */
export function MachinesEmpty() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ServerIcon />
        </EmptyMedia>
        <EmptyTitle>No machines yet</EmptyTitle>
        <EmptyDescription>
          Machines you order, or that are assigned to you, are listed here with their status and hardware.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button render={<Link to="/order" />}>Order a machine</Button>
      </EmptyContent>
    </Empty>
  )
}

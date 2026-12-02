import { ServerIcon } from "lucide-react"

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"

/** The client area's list before anything has been assigned to the user. */
export function MachinesEmpty() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ServerIcon />
        </EmptyMedia>
        <EmptyTitle>No machines yet</EmptyTitle>
        <EmptyDescription>
          Virtual machines assigned to you will be listed here, with their status and hardware.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

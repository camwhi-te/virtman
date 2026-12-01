import { ServerIcon } from "lucide-react"

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"

export function MachinesEmpty() {
  return (
    <Empty className="border border-dashed">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ServerIcon />
        </EmptyMedia>
        <EmptyTitle>No machines yet</EmptyTitle>
        <EmptyDescription>
          Virtual machines you create or import will be listed here, with their host and status.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

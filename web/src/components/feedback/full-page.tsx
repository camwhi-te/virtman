import { RefreshCwIcon } from "lucide-react"

import { BrandMark } from "@/components/brand"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Spinner } from "@/components/ui/spinner"
import { errorMessage } from "./error-message"

export function FullPageLoading() {
  return (
    <div className="grid min-h-svh place-items-center" role="status">
      <Spinner className="text-muted-foreground" />
      <span className="sr-only">Loading…</span>
    </div>
  )
}

/** The app couldn't start: the API didn't answer. */
export function FullPageError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="grid min-h-svh place-items-center px-4">
      <Empty>
        <EmptyHeader>
          <EmptyMedia>
            <BrandMark className="size-8" />
          </EmptyMedia>
          <EmptyTitle>virtman couldn't start</EmptyTitle>
          <EmptyDescription>{errorMessage(error)}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={onRetry}>
            <RefreshCwIcon data-icon="inline-start" />
            Try again
          </Button>
        </EmptyContent>
      </Empty>
    </div>
  )
}

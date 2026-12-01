import { HomeIcon, RefreshCwIcon } from "lucide-react"
import { useEffect } from "react"
import { isRouteErrorResponse, Link, useRouteError } from "react-router"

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
import { errorMessage } from "./error-message"

/**
 * A route's errorElement: a page that crashed while rendering or loading.
 * Inside the app layout it replaces only the page, keeping the header and
 * navigation; at the root it replaces everything.
 */
export function RouteError() {
  const error = useRouteError()
  const notFound = isRouteErrorResponse(error) && error.status === 404

  useEffect(() => {
    if (!notFound) console.error("[route]", error)
  }, [error, notFound])

  return (
    <div className="grid min-h-[60svh] place-items-center px-4 py-12">
      <Empty>
        <EmptyHeader>
          <EmptyMedia>
            <BrandMark className="size-8" />
          </EmptyMedia>
          <EmptyTitle>{notFound ? "This page doesn't exist" : "This page stopped working"}</EmptyTitle>
          <EmptyDescription>
            {notFound ? "Check the address, or go back to your machines." : errorMessage(error)}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="flex-row justify-center">
          {notFound ? null : (
            <Button variant="outline" onClick={() => window.location.reload()}>
              <RefreshCwIcon data-icon="inline-start" />
              Reload page
            </Button>
          )}
          <Button render={<Link to="/" />}>
            <HomeIcon data-icon="inline-start" />
            Go to machines
          </Button>
        </EmptyContent>
      </Empty>
    </div>
  )
}

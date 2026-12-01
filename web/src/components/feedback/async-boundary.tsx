import { QueryErrorResetBoundary } from "@tanstack/react-query"
import { Suspense, type ReactNode } from "react"
import { ErrorBoundary } from "react-error-boundary"

import { SectionError } from "./section-error"

/**
 * Wraps one section that loads data (useSuspenseQuery) or might fail to
 * render: shows `pending` while it loads, and an inline error with Retry if
 * it fails, so one broken section never takes the page down with it.
 * Retry refetches the failed queries and renders the section again.
 */
export function AsyncBoundary({
  pending,
  errorTitle,
  children,
}: {
  pending: ReactNode
  /** e.g. "Sessions couldn't be loaded". */
  errorTitle: string
  children: ReactNode
}) {
  return (
    <QueryErrorResetBoundary>
      {({ reset }) => (
        <ErrorBoundary
          onReset={reset}
          onError={(error) => console.error(`[${errorTitle}]`, error)}
          fallbackRender={({ error, resetErrorBoundary }) => (
            <SectionError title={errorTitle} error={error} onRetry={resetErrorBoundary} />
          )}
        >
          <Suspense fallback={pending}>{children}</Suspense>
        </ErrorBoundary>
      )}
    </QueryErrorResetBoundary>
  )
}

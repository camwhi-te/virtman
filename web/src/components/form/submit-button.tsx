import type { ComponentProps } from "react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

/** A form's submit button: disabled with a spinner while the request runs. */
export function SubmitButton({
  pending,
  children,
  ...props
}: { pending: boolean } & Omit<ComponentProps<typeof Button>, "type">) {
  return (
    <Button type="submit" size="lg" disabled={pending} aria-busy={pending || undefined} {...props}>
      {pending ? <Spinner data-icon="inline-start" /> : null}
      {children}
    </Button>
  )
}

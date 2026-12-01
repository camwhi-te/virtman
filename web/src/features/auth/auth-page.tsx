import type { ReactNode } from "react"
import { Link } from "react-router"

/** The frame of an auth page: title, intro, the form, and a link to the other page. */
export function AuthPage({
  title,
  description,
  documentTitle,
  children,
}: {
  title: string
  description: ReactNode
  /** The browser tab title. */
  documentTitle: string
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-8">
      <title>{`${documentTitle} – virtman`}</title>
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="text-muted-foreground">{description}</p>
      </div>
      {children}
    </div>
  )
}

/** "New to virtman? Create an account". */
export function AuthSwitch({ prompt, to, children }: { prompt: string; to: string; children: ReactNode }) {
  return (
    <p className="text-sm text-muted-foreground">
      {prompt}{" "}
      <Link to={to} className="font-medium text-primary underline-offset-4 hover:underline">
        {children}
      </Link>
    </p>
  )
}

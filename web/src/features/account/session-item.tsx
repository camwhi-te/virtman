import { LogOutIcon, MonitorIcon, SmartphoneIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import type { Session } from "@/features/auth/api"
import { describeUserAgent, formatDateTime, timeAgo } from "@/lib/format"

const isMobile = (ua: string | null) => !!ua && /iPhone|iPad|Android|Mobile/.test(ua)

/** One signed-in browser, with a button to sign it out. */
export function SessionItem({
  session,
  pending,
  onSignOut,
  hideSignOut = false,
}: {
  session: Session
  pending: boolean
  onSignOut: (session: Session) => void
  hideSignOut?: boolean
}) {
  const device = describeUserAgent(session.userAgent) ?? "Unknown browser"
  const Icon = isMobile(session.userAgent) ? SmartphoneIcon : MonitorIcon
  return (
    <Item variant="outline">
      <ItemMedia variant="icon">
        <Icon />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle>
          {device}
          {session.current ? (
            <Badge variant="secondary" className="gap-1.5">
              <span className="size-1.5 rounded-full bg-online" aria-hidden="true" />
              This browser
            </Badge>
          ) : null}
        </ItemTitle>
        <ItemDescription className="flex flex-wrap gap-x-4 gap-y-0.5">
          {session.ip ? <span translate="no" className="font-mono text-xs">{session.ip}</span> : null}
          <span>
            Active{" "}
            <time dateTime={session.lastActiveAt} title={formatDateTime(session.lastActiveAt)}>
              {timeAgo(session.lastActiveAt)}
            </time>
          </span>
          <span>
            Signed in{" "}
            <time dateTime={session.createdAt}>{formatDateTime(session.createdAt)}</time>
          </span>
        </ItemDescription>
      </ItemContent>
      {hideSignOut ? null : (
      <ItemActions>
        <Button
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() => onSignOut(session)}
          aria-label={session.current ? "Sign out of this browser" : `Sign out ${device}`}
        >
          {pending ? <Spinner data-icon="inline-start" /> : <LogOutIcon data-icon="inline-start" />}
          Sign out
        </Button>
      </ItemActions>
      )}
    </Item>
  )
}

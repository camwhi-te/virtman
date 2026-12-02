import { CircleCheckIcon, CircleXIcon, PlugZapIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Spinner } from "@/components/ui/spinner"
import { formatDateTime } from "@/lib/format"
import { describeAdminError } from "../describe-error"
import { useTestStripe, type StripeConnectionResult } from "./api"

function Outcome({ result }: { result: StripeConnectionResult }) {
  if (!result.ok) {
    return (
      <Alert variant="destructive">
        <CircleXIcon aria-hidden="true" />
        <AlertTitle>{result.configured ? "Couldn't talk to Stripe" : "Stripe isn't configured"}</AlertTitle>
        <AlertDescription>{result.error}</AlertDescription>
      </Alert>
    )
  }
  return (
    <Alert>
      <CircleCheckIcon aria-hidden="true" className="text-online" />
      <AlertTitle className="flex flex-wrap items-center gap-2">
        Connected to Stripe
        <Badge variant={result.mode === "live" ? "destructive" : "secondary"}>
          {result.mode === "live" ? "Live mode" : "Test mode"}
        </Badge>
      </AlertTitle>
      <AlertDescription>
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          {result.accountName ? (
            <>
              <dt className="text-muted-foreground">Account</dt>
              <dd>{result.accountName}</dd>
            </>
          ) : null}
          {result.accountId ? (
            <>
              <dt className="text-muted-foreground">Account ID</dt>
              <dd className="font-mono">{result.accountId}</dd>
            </>
          ) : null}
          <dt className="text-muted-foreground">Round trip</dt>
          <dd>{result.latencyMs} ms</dd>
          <dt className="text-muted-foreground">Checked</dt>
          <dd>
            <time dateTime={result.checkedAt}>{formatDateTime(result.checkedAt)}</time>
          </dd>
        </dl>
      </AlertDescription>
    </Alert>
  )
}

/** A "Test" button that makes one call to Stripe with the server's STRIPE_SECRET_KEY. */
export function StripeTest() {
  const test = useTestStripe()
  return (
    <Card>
      <CardHeader>
        <CardTitle>Stripe connection</CardTitle>
        <CardDescription>
          Checks that virtman can reach Stripe with the secret key in its <code>.env</code>.
        </CardDescription>
        <CardAction>
          <Button
            onClick={() => test.mutate()}
            disabled={test.isPending}
            aria-busy={test.isPending || undefined}
          >
            {test.isPending ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <PlugZapIcon data-icon="inline-start" />
            )}
            Test
          </Button>
        </CardAction>
      </CardHeader>
      {test.data || test.isError ? (
        <CardContent aria-live="polite">
          {test.data ? (
            <Outcome result={test.data} />
          ) : (
            <Alert variant="destructive">
              <CircleXIcon aria-hidden="true" />
              <AlertTitle>Test failed</AlertTitle>
              <AlertDescription>{describeAdminError(test.error)}</AlertDescription>
            </Alert>
          )}
        </CardContent>
      ) : null}
    </Card>
  )
}

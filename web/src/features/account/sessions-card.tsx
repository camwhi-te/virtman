import { AsyncBoundary } from "@/components/feedback/async-boundary"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { SessionList, SessionListSkeleton } from "./session-list"
import { SignOutEverywhere } from "./sign-out-everywhere"

/** Where the user is signed in, and the controls to end those sessions. */
export function SessionsCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Where you're signed in</CardTitle>
        <CardDescription>
          Browsers with access to your account. Sign out any you don't recognise.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <AsyncBoundary pending={<SessionListSkeleton />} errorTitle="Sessions couldn't be loaded">
          <SessionList />
        </AsyncBoundary>
      </CardContent>
      <CardFooter className="justify-end">
        <SignOutEverywhere />
      </CardFooter>
    </Card>
  )
}

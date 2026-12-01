import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { useCurrentUser } from "@/features/auth/api"
import { formatDate } from "@/lib/format"

/** The signed-in user's account details. */
export function ProfileCard() {
  const { data: user } = useCurrentUser()
  if (!user) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle>Profile</CardTitle>
        <CardDescription>The account you sign in with.</CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-x-8 gap-y-4 text-sm sm:grid-cols-[max-content_1fr]">
          <dt className="text-muted-foreground">Email</dt>
          <dd className="min-w-0 truncate font-medium">{user.email}</dd>
          <dt className="text-muted-foreground">Member since</dt>
          <dd>
            <time dateTime={user.createdAt}>{formatDate(user.createdAt)}</time>
          </dd>
        </dl>
      </CardContent>
    </Card>
  )
}

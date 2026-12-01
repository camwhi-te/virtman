import { useState } from "react"

import { EmailField } from "@/components/form/form-field"
import { FormAlert } from "@/components/form/form-alert"
import { SubmitButton } from "@/components/form/submit-button"
import { useSchemaForm } from "@/components/form/use-schema-form"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { FieldGroup } from "@/components/ui/field"
import { toast } from "@/components/ui/toast"
import type { UserRole } from "@/features/auth/api"
import { formatDateTime, timeAgo } from "@/lib/format"
import { describeAdminError, isConflict } from "../describe-error"
import { useUpdateUser, type AdminUser, type UpdateUserInput } from "./api"
import { RoleField } from "./role-field"
import { editUserSchema } from "./schemas"
import { RoleBadge, StatusBadge } from "./user-badges"

export function UserOverview({ user, isSelf }: { user: AdminUser; isSelf: boolean }) {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      {/* Keyed by updatedAt: a saved change (or one made elsewhere) resets the form. */}
      <EditUserCard key={user.updatedAt} user={user} isSelf={isSelf} />
      <AccountFacts user={user} />
    </div>
  )
}

function EditUserCard({ user, isSelf }: { user: AdminUser; isSelf: boolean }) {
  const update = useUpdateUser(user.id)
  const [role, setRole] = useState<UserRole>(user.role)
  const [email, setEmail] = useState(user.email)
  const dirty = role !== user.role || email.trim().toLowerCase() !== user.email

  const { errors, formProps } = useSchemaForm(editUserSchema, (values, { setFieldError }) => {
    const changes: UpdateUserInput = {}
    if (values.email.toLowerCase() !== user.email) changes.email = values.email
    if (values.role && values.role !== user.role) changes.role = values.role
    if (!Object.keys(changes).length) return
    update.mutate(changes, {
      onSuccess: () => toast.add({ title: "Changes saved", type: "success" }),
      onError: (error) => {
        if (isConflict(error) && changes.email) setFieldError("email", "Another user already has this email.")
      },
    })
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle>Details</CardTitle>
        <CardDescription>The email they sign in with, and what they can access.</CardDescription>
      </CardHeader>
      <form {...formProps} className="contents">
        <CardContent>
          <FieldGroup>
            <FormAlert>
              {update.isError && !(isConflict(update.error) && errors.email) ? describeAdminError(update.error) : null}
            </FormAlert>
            <EmailField
              name="email"
              label="Email"
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              error={errors.email}
            />
            <RoleField
              value={role}
              onChange={setRole}
              disabled={isSelf}
              disabledReason={isSelf ? "You can't change your own role. Another admin can." : undefined}
            />
          </FieldGroup>
        </CardContent>
        <CardFooter className="justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            disabled={!dirty || update.isPending}
            onClick={() => {
              setEmail(user.email)
              setRole(user.role)
              update.reset()
            }}
          >
            Discard
          </Button>
          <SubmitButton pending={update.isPending} disabled={!dirty || update.isPending} size="default">
            Save changes
          </SubmitButton>
        </CardFooter>
      </form>
    </Card>
  )
}

function AccountFacts({ user }: { user: AdminUser }) {
  const rows: [string, React.ReactNode][] = [
    ["Role", <RoleBadge key="r" role={user.role} />],
    [
      "Status",
      <span key="s" className="flex flex-wrap items-center gap-2">
        <StatusBadge disabledAt={user.disabledAt} />
        {user.disabledAt ? (
          <span className="text-muted-foreground">since {formatDateTime(user.disabledAt)}</span>
        ) : null}
      </span>,
    ],
    ["Active sessions", <span key="n" className="tabular-nums">{user.activeSessions}</span>],
    [
      "Last active",
      user.lastActiveAt ? (
        <time key="l" dateTime={user.lastActiveAt} title={formatDateTime(user.lastActiveAt)}>
          {timeAgo(user.lastActiveAt)}
        </time>
      ) : (
        "Never, or no live session"
      ),
    ],
    ["Created", <time key="c" dateTime={user.createdAt}>{formatDateTime(user.createdAt)}</time>],
    ["Last changed", <time key="u" dateTime={user.updatedAt}>{formatDateTime(user.updatedAt)}</time>],
    [
      "User ID",
      <code key="i" translate="no" className="font-mono text-xs break-all">
        {user.id}
      </code>,
    ],
  ]
  return (
    <Card>
      <CardHeader>
        <CardTitle>Account</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[max-content_minmax(0,1fr)] items-center gap-x-6 gap-y-3 text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  )
}

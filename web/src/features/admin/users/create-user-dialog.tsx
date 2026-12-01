import { PlusIcon } from "lucide-react"
import { useState } from "react"

import { EmailField, PasswordField } from "@/components/form/form-field"
import { FormAlert } from "@/components/form/form-alert"
import { SubmitButton } from "@/components/form/submit-button"
import { useSchemaForm } from "@/components/form/use-schema-form"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { FieldGroup } from "@/components/ui/field"
import { toast } from "@/components/ui/toast"
import type { UserRole } from "@/features/auth/api"
import { describeAdminError, isConflict } from "../describe-error"
import { useCreateUser, type AdminUser } from "./api"
import { RoleField } from "./role-field"
import { createUserSchema } from "./schemas"

/** "New user": email, a starting password and the role. */
export function CreateUserDialog({ onCreated }: { onCreated: (user: AdminUser) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button />}>
        <PlusIcon data-icon="inline-start" />
        New user
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New user</DialogTitle>
          <DialogDescription>
            They sign in with this email and password. Share the password with them securely.
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so the form starts empty every time. */}
        {open ? (
          <CreateUserForm
            onCreated={(user) => {
              setOpen(false)
              onCreated(user)
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function CreateUserForm({ onCreated }: { onCreated: (user: AdminUser) => void }) {
  const create = useCreateUser()
  const [role, setRole] = useState<UserRole>("user")
  const { errors, formProps } = useSchemaForm(createUserSchema, (values, { setFieldError }) =>
    create.mutate(values, {
      onSuccess: ({ user }) => {
        toast.add({ title: "User created", description: user.email, type: "success" })
        onCreated(user)
      },
      onError: (error) => {
        if (isConflict(error)) setFieldError("email", "A user with this email already exists.")
      },
    })
  )

  return (
    <form {...formProps}>
      <FieldGroup>
        <FormAlert>
          {create.isError && !isConflict(create.error) ? describeAdminError(create.error) : null}
        </FormAlert>
        <EmailField name="email" label="Email" autoComplete="off" error={errors.email} />
        <PasswordField
          name="password"
          label="Password"
          autoComplete="new-password"
          error={errors.password}
          description="At least 12 characters."
        />
        <RoleField value={role} onChange={setRole} />
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <SubmitButton pending={create.isPending} size="default">
            Create user
          </SubmitButton>
        </DialogFooter>
      </FieldGroup>
    </form>
  )
}

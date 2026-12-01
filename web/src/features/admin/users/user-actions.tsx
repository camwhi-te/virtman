import { BanIcon, CheckCircle2Icon, EllipsisIcon, KeyRoundIcon, LogOutIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { useNavigate } from "react-router"

import { PasswordField } from "@/components/form/form-field"
import { FormAlert } from "@/components/form/form-alert"
import { SubmitButton } from "@/components/form/submit-button"
import { useSchemaForm } from "@/components/form/use-schema-form"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { FieldGroup } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { describeAdminError } from "../describe-error"
import {
  useDeleteUser,
  useRevokeAllUserSessions,
  useSetPassword,
  useUpdateUser,
  type AdminUser,
} from "./api"
import { setPasswordSchema } from "./schemas"

type Open = "password" | "disable" | "sign-out" | "delete" | null

/** The ⋯ menu on a user's page, and the dialogs it opens. */
export function UserActions({ user, isSelf }: { user: AdminUser; isSelf: boolean }) {
  const [open, setOpen] = useState<Open>(null)
  const update = useUpdateUser(user.id)
  const close = () => setOpen(null)

  const enable = () =>
    update.mutate(
      { disabled: false },
      {
        onSuccess: () => toast.add({ title: "User enabled", description: `${user.email} can sign in again.`, type: "success" }),
        onError: (error) => toast.add({ title: "Couldn't enable the user", description: describeAdminError(error), type: "error" }),
      }
    )

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" aria-label={`Actions for ${user.email}`} />}>
          <EllipsisIcon data-icon="inline-start" />
          Actions
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => setOpen("password")}>
              <KeyRoundIcon />
              Set password…
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setOpen("sign-out")} disabled={user.activeSessions === 0}>
              <LogOutIcon />
              Sign out everywhere…
            </DropdownMenuItem>
            {user.disabledAt ? (
              <DropdownMenuItem onClick={enable} disabled={update.isPending}>
                <CheckCircle2Icon />
                Enable account
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onClick={() => setOpen("disable")} disabled={isSelf}>
                <BanIcon />
                Disable account…
              </DropdownMenuItem>
            )}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem variant="destructive" onClick={() => setOpen("delete")} disabled={isSelf}>
              <Trash2Icon />
              Delete user…
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <SetPasswordDialog user={user} isSelf={isSelf} open={open === "password"} onClose={close} />
      <DisableDialog user={user} open={open === "disable"} onClose={close} />
      <SignOutEverywhereDialog user={user} isSelf={isSelf} open={open === "sign-out"} onClose={close} />
      <DeleteDialog user={user} open={open === "delete"} onClose={close} />
    </>
  )
}

interface DialogProps {
  user: AdminUser
  open: boolean
  onClose: () => void
}

function SetPasswordDialog({ user, isSelf, open, onClose }: DialogProps & { isSelf: boolean }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Set a new password</DialogTitle>
          <DialogDescription>
            For <span className="font-medium text-foreground">{user.email}</span>.{" "}
            {isSelf
              ? "Your other browsers are signed out; this one stays signed in."
              : "They're signed out everywhere and must use the new password."}
          </DialogDescription>
        </DialogHeader>
        {open ? <SetPasswordForm user={user} onDone={onClose} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function SetPasswordForm({ user, onDone }: { user: AdminUser; onDone: () => void }) {
  const setPassword = useSetPassword(user.id)
  const { errors, formProps } = useSchemaForm(setPasswordSchema, ({ password }) =>
    setPassword.mutate(password, {
      onSuccess: () => {
        toast.add({ title: "Password changed", description: user.email, type: "success" })
        onDone()
      },
    })
  )
  return (
    <form {...formProps}>
      <FieldGroup>
        <FormAlert>{setPassword.isError ? describeAdminError(setPassword.error) : null}</FormAlert>
        <PasswordField
          name="password"
          label="New password"
          autoComplete="new-password"
          error={errors.password}
          description="At least 12 characters."
        />
        <PasswordField name="confirm" label="Repeat the password" autoComplete="new-password" error={errors.confirm} />
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <SubmitButton pending={setPassword.isPending} size="default">
            Set password
          </SubmitButton>
        </DialogFooter>
      </FieldGroup>
    </form>
  )
}

function DisableDialog({ user, open, onClose }: DialogProps) {
  const update = useUpdateUser(user.id)
  const confirm = () =>
    update.mutate(
      { disabled: true },
      {
        onSuccess: () => {
          toast.add({ title: "User disabled", description: `${user.email} was signed out everywhere.`, type: "success" })
          onClose()
        },
        onError: (error) =>
          toast.add({ title: "Couldn't disable the user", description: describeAdminError(error), type: "error" }),
      }
    )
  return (
    <Confirm
      open={open}
      onClose={onClose}
      title={`Disable ${user.email}?`}
      description="They're signed out everywhere and can't sign in until an admin enables the account again. Nothing is deleted."
      action="Disable account"
      pending={update.isPending}
      onConfirm={confirm}
    />
  )
}

function SignOutEverywhereDialog({ user, isSelf, open, onClose }: DialogProps & { isSelf: boolean }) {
  const revokeAll = useRevokeAllUserSessions(user.id)
  const confirm = () =>
    revokeAll.mutate(undefined, {
      onSuccess: () => {
        toast.add({ title: "Signed out everywhere", description: user.email, type: "success" })
        onClose()
      },
      onError: (error) =>
        toast.add({ title: "Couldn't end the sessions", description: describeAdminError(error), type: "error" }),
    })
  return (
    <Confirm
      open={open}
      onClose={onClose}
      title={`Sign ${user.email} out everywhere?`}
      description={
        isSelf
          ? "Every other browser you're signed in on is signed out. This one stays signed in."
          : `All ${user.activeSessions} of their sessions end. They can sign in again with their password.`
      }
      action="Sign out everywhere"
      pending={revokeAll.isPending}
      onConfirm={confirm}
    />
  )
}

function DeleteDialog({ user, open, onClose }: DialogProps) {
  const remove = useDeleteUser()
  const navigate = useNavigate()
  const confirm = () =>
    remove.mutate(user.id, {
      onSuccess: () => {
        toast.add({ title: "User deleted", description: user.email, type: "success" })
        onClose()
        void navigate("/admin/users", { replace: true })
      },
      onError: (error) =>
        toast.add({ title: "Couldn't delete the user", description: describeAdminError(error), type: "error" }),
    })
  return (
    <Confirm
      open={open}
      onClose={onClose}
      title={`Delete ${user.email}?`}
      description="The account and its sessions are deleted for good. Its history stays in the logs. To keep the account but stop sign-ins, disable it instead."
      action="Delete user"
      pending={remove.isPending}
      onConfirm={confirm}
    />
  )
}

function Confirm({
  open,
  onClose,
  title,
  description,
  action,
  pending,
  onConfirm,
}: {
  open: boolean
  onClose: () => void
  title: string
  description: string
  action: string
  pending: boolean
  onConfirm: () => void
}) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={pending} onClick={onConfirm}>
            {pending ? <Spinner data-icon="inline-start" /> : null}
            {action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

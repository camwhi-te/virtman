import { useState } from "react"
import { useNavigate } from "react-router"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useSignOutEverywhere } from "@/features/auth/api"

/** Ends every session, this browser's included, after confirming. */
export function SignOutEverywhere() {
  const [open, setOpen] = useState(false)
  const signOutEverywhere = useSignOutEverywhere()
  const navigate = useNavigate()

  const confirm = () =>
    signOutEverywhere.mutate(undefined, {
      onSuccess: () => {
        setOpen(false)
        toast.add({ title: "Signed out everywhere", type: "success" })
        void navigate("/sign-in", { replace: true })
      },
      onError: () =>
        toast.add({ title: "Couldn't sign out everywhere", description: "Try again.", type: "error" }),
    })

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger render={<Button variant="destructive" />}>Sign out everywhere</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Sign out of every browser?</AlertDialogTitle>
          <AlertDialogDescription>
            Every session ends, including this one. You'll need your password to sign in again.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={signOutEverywhere.isPending}
            onClick={confirm}
          >
            {signOutEverywhere.isPending ? <Spinner data-icon="inline-start" /> : null}
            Sign out everywhere
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

import { TriangleAlertIcon, UserRoundIcon } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"

import { FormAlert } from "@/components/form/form-alert"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { describeAdminError } from "../describe-error"
import { UserPicker, type PickedUser } from "../users/user-picker"
import { useAssignVmOwner, type AdminVm } from "./api"

/** The owner as a link to their user page, or "Unassigned". */
export function VmOwnerLink({ vm }: { vm: Pick<AdminVm, "ownerId" | "ownerEmail"> }) {
  if (!vm.ownerId) return <span className="text-muted-foreground">Unassigned</span>
  return (
    <Link to={`/admin/users/${vm.ownerId}?tab=vms`} className="underline-offset-4 hover:underline">
      {vm.ownerEmail}
    </Link>
  )
}

/** Who the VM belongs to (whose client area lists it), and changing that. */
export function VmOwnerCard({ vm }: { vm: AdminVm }) {
  const [open, setOpen] = useState(false)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Owner</CardTitle>
        <CardDescription>
          {vm.ownerId
            ? "Sees this VM in their client area, and can start, stop and reboot it."
            : "Nobody: it isn't in anyone's client area."}
        </CardDescription>
        <CardAction>
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            {vm.ownerId ? "Change" : "Assign"}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <p className="flex items-center gap-2 text-sm">
          {vm.ownerId ? (
            <UserRoundIcon className="size-4 text-muted-foreground" aria-hidden="true" />
          ) : (
            <TriangleAlertIcon className="size-4 text-signal" aria-hidden="true" />
          )}
          <VmOwnerLink vm={vm} />
        </p>
      </CardContent>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{vm.ownerId ? `Change who owns ${vm.name}` : `Assign ${vm.name}`}</DialogTitle>
            <DialogDescription>
              The owner sees it in their client area. Only virtman's record changes: nothing is sent to the VM or its host.
            </DialogDescription>
          </DialogHeader>
          {/* Mounted only while open, so it starts from the current owner every time. */}
          {open ? <AssignOwnerForm vm={vm} onDone={() => setOpen(false)} /> : null}
        </DialogContent>
      </Dialog>
    </Card>
  )
}

function AssignOwnerForm({ vm, onDone }: { vm: AdminVm; onDone: () => void }) {
  const assign = useAssignVmOwner(vm.id)
  const [picked, setPicked] = useState<PickedUser | null>(
    vm.ownerId && vm.ownerEmail ? { id: vm.ownerId, email: vm.ownerEmail } : null
  )

  const save = (ownerId: string | null) =>
    assign.mutate(ownerId, {
      onSuccess: ({ vm: after }) => {
        toast.add({
          title: after.ownerId ? "Owner changed" : "VM unassigned",
          description: after.ownerId ? `${after.name} now belongs to ${after.ownerEmail}.` : `${after.name} belongs to nobody.`,
          type: "success",
        })
        onDone()
      },
    })

  const unchanged = (picked?.id ?? null) === vm.ownerId
  return (
    <div className="flex flex-col gap-4">
      <FormAlert>{assign.error ? describeAdminError(assign.error, "VM") : null}</FormAlert>
      <UserPicker value={picked} onChange={setPicked} />
      <DialogFooter className="sm:justify-between">
        {vm.ownerId ? (
          <Button variant="ghost" className="text-destructive" disabled={assign.isPending} onClick={() => save(null)}>
            Unassign
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button disabled={!picked || unchanged || assign.isPending} onClick={() => picked && save(picked.id)}>
            {assign.isPending ? <Spinner data-icon="inline-start" /> : null}
            Save owner
          </Button>
        </div>
      </DialogFooter>
    </div>
  )
}

import { Trash2Icon } from "lucide-react"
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
} from "@/components/ui/alert-dialog"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { adminVmScope } from "@/features/vms/scope"
import { VmPowerActions } from "@/features/vms/vm-power-actions"
import { describeAdminError } from "../describe-error"
import { useDeleteVm, type AdminVm } from "./api"

/** The shared power controls, with Delete (admins only) at the bottom of the ⋯ menu. */
export function VmActions({ vm }: { vm: AdminVm }) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  return (
    <>
      <VmPowerActions
        scope={adminVmScope}
        vm={vm}
        menu={({ running }) => (
          <DropdownMenuItem
            variant="destructive"
            onClick={() => setConfirmDelete(true)}
            disabled={running}
            title={running ? "Stop the VM first" : undefined}
          >
            <Trash2Icon />
            {running ? "Delete (stop it first)" : "Delete VM…"}
          </DropdownMenuItem>
        )}
      />
      <DeleteDialog vm={vm} open={confirmDelete} onClose={() => setConfirmDelete(false)} />
    </>
  )
}

/** Deleting destroys the VM and its disks on the node, so the name has to be typed. */
function DeleteDialog({ vm, open, onClose }: { vm: AdminVm; open: boolean; onClose: () => void }) {
  const remove = useDeleteVm()
  const navigate = useNavigate()
  const [typed, setTyped] = useState("")
  const matches = typed.trim() === vm.name

  const confirm = () =>
    remove.mutate(vm.id, {
      onSuccess: () => {
        toast.add({
          title: "VM deleted",
          description: `${vm.name} (${vm.vmid}) and its disks were destroyed on ${vm.hostName}.`,
          type: "success",
        })
        onClose()
        void navigate(adminVmScope.listPath, { replace: true })
      },
      onError: (error) =>
        toast.add({
          title: "Couldn't delete the VM",
          description: describeAdminError(error, "VM"),
          type: "error",
        }),
    })

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setTyped("")
          onClose()
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{`Delete ${vm.name}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {`VM ${vm.vmid} is destroyed on ${vm.hostName}, with all its disks. This can't be undone. Its history stays in virtman's logs.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Field>
          <FieldLabel htmlFor="confirm-vm-name">
            Type <span className="font-mono">{vm.name}</span> to confirm
          </FieldLabel>
          <Input
            id="confirm-vm-name"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <FieldDescription>The VM's name, exactly.</FieldDescription>
        </Field>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={!matches || remove.isPending} onClick={confirm}>
            {remove.isPending ? <Spinner data-icon="inline-start" /> : null}
            Delete VM
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

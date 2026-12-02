import {
  EllipsisIcon,
  PlayIcon,
  PowerIcon,
  RotateCwIcon,
  SquareIcon,
  Trash2Icon,
} from "lucide-react"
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
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { describeAdminError } from "../describe-error"
import { useDeleteVm, useVmPower, type PowerAction, type Vm } from "./api"

const ACTIONS: Record<
  PowerAction,
  { label: string; doing: string; done: string; slow: string }
> = {
  start: { label: "Start", doing: "Starting", done: "Started", slow: "It's still starting." },
  shutdown: {
    label: "Shut down",
    doing: "Shutting down",
    done: "Shut down",
    slow: "The guest hasn't finished shutting down yet. If it never does (no ACPI or guest agent), use Stop.",
  },
  stop: { label: "Stop", doing: "Stopping", done: "Stopped", slow: "It's still stopping." },
  reboot: {
    label: "Reboot",
    doing: "Rebooting",
    done: "Rebooted",
    slow: "The guest hasn't finished rebooting yet. It needs ACPI or the guest agent to reboot.",
  },
}

/** Start (or shut down), and the ⋯ menu: reboot, stop (power off), delete. */
export function VmActions({ vm }: { vm: Vm }) {
  const power = useVmPower(vm.id)
  const [confirm, setConfirm] = useState<"stop" | "delete" | null>(null)
  const running = vm.status === "running"

  const run = (action: PowerAction) =>
    power.mutate(action, {
      onSuccess: ({ done }) => {
        toast.add({
          title: done ? `${ACTIONS[action].done}` : `${ACTIONS[action].doing}…`,
          description: done ? vm.name : `${vm.name}: ${ACTIONS[action].slow}`,
          type: done ? "success" : "warning",
        })
        setConfirm(null)
      },
      onError: (error) =>
        toast.add({
          title: `Couldn't ${ACTIONS[action].label.toLowerCase()} ${vm.name}`,
          description: describeAdminError(error, "VM"),
          type: "error",
        }),
    })

  if (vm.template) {
    return (
      <div className="flex items-center gap-2">
        <MoreMenu vm={vm} running={false} pending={power.isPending} onAction={run} onConfirm={setConfirm} />
        <DeleteDialog vm={vm} open={confirm === "delete"} onClose={() => setConfirm(null)} />
      </div>
    )
  }

  const primary: PowerAction = running ? "shutdown" : "start"
  return (
    <div className="flex items-center gap-2">
      <Button
        variant="outline"
        onClick={() => run(primary)}
        disabled={power.isPending}
        aria-busy={power.isPending || undefined}
      >
        {power.isPending ? (
          <Spinner data-icon="inline-start" />
        ) : running ? (
          <PowerIcon data-icon="inline-start" />
        ) : (
          <PlayIcon data-icon="inline-start" />
        )}
        {power.isPending
          ? `${ACTIONS[power.variables ?? primary].doing}…`
          : ACTIONS[primary].label}
      </Button>
      <MoreMenu vm={vm} running={running} pending={power.isPending} onAction={run} onConfirm={setConfirm} />

      <AlertDialog open={confirm === "stop"} onOpenChange={(next) => !next && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{`Stop ${vm.name}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              This cuts the power: the guest doesn't get to shut down, and anything it
              hasn't written to disk is lost. Use Shut down when the guest can handle it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={power.isPending} onClick={() => run("stop")}>
              {power.isPending ? <Spinner data-icon="inline-start" /> : null}
              Stop VM
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <DeleteDialog vm={vm} open={confirm === "delete"} onClose={() => setConfirm(null)} />
    </div>
  )
}

function MoreMenu({
  vm,
  running,
  pending,
  onAction,
  onConfirm,
}: {
  vm: Vm
  running: boolean
  pending: boolean
  onAction: (action: PowerAction) => void
  onConfirm: (which: "stop" | "delete") => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="outline" size="icon" aria-label={`More actions for ${vm.name}`} />}
      >
        <EllipsisIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {running ? (
          <>
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => onAction("reboot")} disabled={pending}>
                <RotateCwIcon />
                Reboot
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onConfirm("stop")} disabled={pending}>
                <SquareIcon />
                Stop (power off)…
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuGroup>
          <DropdownMenuItem
            variant="destructive"
            onClick={() => onConfirm("delete")}
            disabled={running}
            title={running ? "Stop the VM first" : undefined}
          >
            <Trash2Icon />
            {running ? "Delete (stop it first)" : "Delete VM…"}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Deleting destroys the VM and its disks on the node, so the name has to be typed. */
function DeleteDialog({ vm, open, onClose }: { vm: Vm; open: boolean; onClose: () => void }) {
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
        void navigate("/admin/vms", { replace: true })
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
          <AlertDialogAction
            variant="destructive"
            disabled={!matches || remove.isPending}
            onClick={confirm}
          >
            {remove.isPending ? <Spinner data-icon="inline-start" /> : null}
            Delete VM
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

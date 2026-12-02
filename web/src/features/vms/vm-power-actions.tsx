import { EllipsisIcon, PlayIcon, PowerIcon, RotateCwIcon, SquareIcon } from "lucide-react"
import { useState, type ReactNode } from "react"

import { describeActionError } from "@/components/feedback/error-message"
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
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { useVmPower } from "./api"
import type { VmScope } from "./scope"
import type { PowerAction, Vm } from "./types"

const ACTIONS: Record<PowerAction, { label: string; doing: string; done: string; slow: string }> = {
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

/**
 * Start (or shut down), and the ⋯ menu: reboot and stop (power off, after a
 * confirmation). The same controls in both areas; an area adds its own menu
 * items below them with `menu` (the admin area's Delete).
 */
export function VmPowerActions({
  scope,
  vm,
  menu,
}: {
  scope: VmScope
  vm: Vm
  /** Extra ⋯ menu items, in their own group at the bottom. */
  menu?: (state: { running: boolean }) => ReactNode
}) {
  const power = useVmPower(scope, vm.id)
  const [confirmStop, setConfirmStop] = useState(false)
  const running = vm.status === "running"
  const extra = menu?.({ running: running && !vm.template })

  const run = (action: PowerAction) =>
    power.mutate(action, {
      onSuccess: ({ done }) => {
        toast.add({
          title: done ? ACTIONS[action].done : `${ACTIONS[action].doing}…`,
          description: done ? vm.name : `${vm.name}: ${ACTIONS[action].slow}`,
          type: done ? "success" : "warning",
        })
        setConfirmStop(false)
      },
      onError: (error) =>
        toast.add({
          title: `Couldn't ${ACTIONS[action].label.toLowerCase()} ${vm.name}`,
          description: describeActionError(error, { noun: "VM", forbidden: scope.forbidden }),
          type: "error",
        }),
    })

  // A template can't run: only the area's own items, if any.
  if (vm.template) {
    return extra ? (
      <div className="flex items-center gap-2">
        <MoreMenu vm={vm}>{extra}</MoreMenu>
      </div>
    ) : null
  }

  const primary: PowerAction = running ? "shutdown" : "start"
  const powerItems = running ? (
    <DropdownMenuGroup>
      <DropdownMenuItem onClick={() => run("reboot")} disabled={power.isPending}>
        <RotateCwIcon />
        Reboot
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => setConfirmStop(true)} disabled={power.isPending}>
        <SquareIcon />
        Stop (power off)…
      </DropdownMenuItem>
    </DropdownMenuGroup>
  ) : null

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
        {power.isPending ? `${ACTIONS[power.variables ?? primary].doing}…` : ACTIONS[primary].label}
      </Button>
      {powerItems || extra ? (
        <MoreMenu vm={vm}>
          {powerItems}
          {powerItems && extra ? <DropdownMenuSeparator /> : null}
          {extra ? <DropdownMenuGroup>{extra}</DropdownMenuGroup> : null}
        </MoreMenu>
      ) : null}

      <AlertDialog open={confirmStop} onOpenChange={(next) => !next && setConfirmStop(false)}>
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
    </div>
  )
}

function MoreMenu({ vm, children }: { vm: Vm; children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="outline" size="icon" aria-label={`More actions for ${vm.name}`} />}
      >
        <EllipsisIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

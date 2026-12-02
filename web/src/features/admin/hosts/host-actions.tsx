import {
  BanIcon,
  CheckCircle2Icon,
  EllipsisIcon,
  PlugZapIcon,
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
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { describeAdminError } from "../describe-error"
import { useDeleteHost, useTestHost, useUpdateHost, type Host } from "./api"

/** "Test connection", and the ⋯ menu: enable/disable, remove. */
export function HostActions({ host }: { host: Host }) {
  const [confirm, setConfirm] = useState<"disable" | "delete" | null>(null)
  const test = useTestHost(host.id)
  const update = useUpdateHost(host.id)

  const runTest = () =>
    test.mutate(undefined, {
      onSuccess: ({ check }) =>
        check.ok
          ? toast.add({
              title: "Connected",
              description: `Proxmox VE ${check.version}${check.node ? ` on ${check.node}` : ""}.`,
              type: "success",
            })
          : toast.add({
              title: "Connection failed",
              description: `${check.message}.`,
              type: "error",
            }),
      onError: (error) =>
        toast.add({
          title: "Couldn't run the test",
          description: describeAdminError(error, "host"),
          type: "error",
        }),
    })

  const setEnabled = (enabled: boolean) =>
    update.mutate(
      { enabled },
      {
        onSuccess: () => {
          toast.add({
            title: enabled ? "Host enabled" : "Host disabled",
            description: host.name,
            type: "success",
          })
          setConfirm(null)
        },
        onError: (error) =>
          toast.add({
            title: enabled
              ? "Couldn't enable the host"
              : "Couldn't disable the host",
            description: describeAdminError(error, "host"),
            type: "error",
          }),
      }
    )

  return (
    <div className="flex items-center gap-2">
      <Button
        variant="outline"
        onClick={runTest}
        disabled={test.isPending}
        aria-busy={test.isPending || undefined}
      >
        {test.isPending ? (
          <Spinner data-icon="inline-start" />
        ) : (
          <PlugZapIcon data-icon="inline-start" />
        )}
        Test connection
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="outline"
              size="icon"
              aria-label={`More actions for ${host.name}`}
            />
          }
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          <DropdownMenuGroup>
            {host.enabled ? (
              <DropdownMenuItem onClick={() => setConfirm("disable")}>
                <BanIcon />
                Disable host…
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem
                onClick={() => setEnabled(true)}
                disabled={update.isPending}
              >
                <CheckCircle2Icon />
                Enable host
              </DropdownMenuItem>
            )}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem
              variant="destructive"
              onClick={() => setConfirm("delete")}
            >
              <Trash2Icon />
              Remove host…
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <Confirm
        open={confirm === "disable"}
        onClose={() => setConfirm(null)}
        title={`Disable ${host.name}?`}
        description="It stays configured, but virtman stops using it until it's enabled again. Nothing changes on the Proxmox node."
        action="Disable host"
        pending={update.isPending}
        onConfirm={() => setEnabled(false)}
      />
      <DeleteDialog
        host={host}
        open={confirm === "delete"}
        onClose={() => setConfirm(null)}
      />
    </div>
  )
}

function DeleteDialog({
  host,
  open,
  onClose,
}: {
  host: Host
  open: boolean
  onClose: () => void
}) {
  const remove = useDeleteHost()
  const navigate = useNavigate()
  const confirm = () =>
    remove.mutate(host.id, {
      onSuccess: () => {
        toast.add({
          title: "Host removed",
          description: `${host.name} was removed from virtman.`,
          type: "success",
        })
        onClose()
        void navigate("/admin/hosts", { replace: true })
      },
      onError: (error) =>
        toast.add({
          title: "Couldn't remove the host",
          description: describeAdminError(error, "host"),
          type: "error",
        }),
    })
  return (
    <Confirm
      open={open}
      onClose={onClose}
      title={`Remove ${host.name} from virtman?`}
      description="virtman forgets this host: its address, token, settings and tags. The Proxmox node and everything on it are left exactly as they are, and the API token still exists there (revoke it in Proxmox if it's no longer needed). The host's history stays in the logs."
      action="Remove host"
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
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={onConfirm}
          >
            {pending ? <Spinner data-icon="inline-start" /> : null}
            {action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

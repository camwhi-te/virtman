import { DiscIcon, EllipsisIcon, PencilIcon, PlusIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react"
import { useState } from "react"

import { DataTable, type Column } from "@/components/data-table/data-table"
import { SectionError } from "@/components/feedback/section-error"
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
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { toast } from "@/components/ui/toast"
import { describeAdminError } from "../describe-error"
import { OS_FAMILIES, useDeleteImage, useImages, type OsImage } from "./api"
import { ImageDialog } from "./image-dialog"

/** The operating systems the store offers, and the template each is cloned from on each host. */
export function ImagesTable() {
  const query = useImages()
  const [creating, setCreating] = useState(false)

  const columns: Column<OsImage>[] = [
    {
      id: "name",
      header: "Name",
      cell: (image) => (
        <span className="flex flex-col">
          <span className="flex items-center gap-2 font-medium">
            {image.name}
            {image.active ? null : <Badge variant="secondary">Hidden</Badge>}
          </span>
          <span className="text-xs text-muted-foreground">{OS_FAMILIES.find((f) => f.value === image.family)?.label}</span>
        </span>
      ),
    },
    {
      id: "user",
      header: "Default user",
      cell: (image) => (
        <span className="font-mono text-sm" translate="no">
          {image.defaultUser}
        </span>
      ),
    },
    {
      id: "templates",
      header: "Templates",
      className: "text-sm",
      cell: (image) =>
        image.templates.length ? (
          <ul className="flex flex-col">
            {image.templates.map((t) => (
              <li key={t.hostId} className="flex items-center gap-1.5 whitespace-nowrap">
                {t.hostName}
                <span className="text-muted-foreground tabular-nums" translate="no">
                  {t.vmid}
                  {t.templateName ? ` · ${t.templateName}` : null}
                </span>
                {t.templateName ? null : (
                  <span className="inline-flex items-center gap-1 text-destructive">
                    <TriangleAlertIcon className="size-3.5" aria-hidden="true" />
                    missing
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <span className="text-muted-foreground">None: not offered</span>
        ),
    },
    { id: "order", header: "Position", className: "tabular-nums text-sm", cell: (image) => image.sortOrder },
    { id: "actions", header: <span className="sr-only">Actions</span>, className: "w-0", cell: (image) => <ImageActions image={image} /> },
  ]

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-muted-foreground">
          Customers pick one when they order. It's offered only where a host has its template.
        </p>
        <Button onClick={() => setCreating(true)}>
          <PlusIcon data-icon="inline-start" />
          New operating system
        </Button>
      </div>
      {query.isError ? (
        <SectionError title="The operating systems couldn't be loaded" error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <DataTable
          label="Operating systems"
          columns={columns}
          rows={query.data}
          rowKey={(image) => image.id}
          loading={query.isPending}
          empty={
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <DiscIcon />
                </EmptyMedia>
                <EmptyTitle>No operating systems yet</EmptyTitle>
                <EmptyDescription>Make a cloud-init template VM on a host, then add it here.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="outline" onClick={() => setCreating(true)}>
                  New operating system
                </Button>
              </EmptyContent>
            </Empty>
          }
        />
      )}
      <ImageDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  )
}

function ImageActions({ image }: { image: OsImage }) {
  const [open, setOpen] = useState<"edit" | "delete" | null>(null)
  const remove = useDeleteImage()

  const confirmDelete = () =>
    remove.mutate(image.id, {
      onSuccess: () => {
        toast.add({ title: "Operating system deleted", description: image.name, type: "success" })
        setOpen(null)
      },
      onError: (error) => toast.add({ title: "Couldn't delete it", description: describeAdminError(error, "operating system"), type: "error" }),
    })

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${image.name}`} />}>
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => setOpen("edit")}>
              <PencilIcon />
              Edit…
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem variant="destructive" onClick={() => setOpen("delete")}>
              <Trash2Icon />
              Delete…
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <ImageDialog image={image} open={open === "edit"} onClose={() => setOpen(null)} />
      <AlertDialog open={open === "delete"} onOpenChange={(next) => !next && setOpen(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {image.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              It leaves the store. Machines already made from it keep running, and the template VMs stay on their hosts.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={confirmDelete} disabled={remove.isPending}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

import { ChevronLeftIcon } from "lucide-react"
import { useState } from "react"
import { Link, useNavigate } from "react-router"

import { PageHeader } from "@/components/layout/page-header"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { toast } from "@/components/ui/toast"
import { useCreateHost } from "@/features/admin/hosts/api"
import {
  EnrolmentImport,
  enrolmentToForm,
} from "@/features/admin/hosts/enrolment-import"
import { HostForm, type HostFormSubmit } from "@/features/admin/hosts/host-form"

export default function AdminNewHostPage() {
  const create = useCreateHost()
  const navigate = useNavigate()
  // Each import remounts the form with the file's values.
  const [initial, setInitial] = useState<{
    key: number
    values: Partial<HostFormSubmit>
  }>({ key: 0, values: {} })

  return (
    <>
      <Link
        to="/admin/hosts"
        className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronLeftIcon className="size-4" aria-hidden="true" />
        Hosts
      </Link>
      <PageHeader
        title="Add host"
        description="One Proxmox VE node. virtman signs in with an API token and checks the connection before saving."
      />
      {/* The import comes first on small screens; beside the form on large ones. */}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="lg:col-start-2 lg:row-start-1">
          <EnrolmentImport
            onImport={(file) => {
              create.reset()
              setInitial((current) => ({
                key: current.key + 1,
                values: enrolmentToForm(file),
              }))
            }}
          />
        </div>
        <Card className="lg:col-start-1 lg:row-start-1">
          <CardContent>
            <HostForm
              key={initial.key}
              initial={initial.values}
              pending={create.isPending}
              error={create.error}
              submitLabel="Add host"
              onSubmit={(values, { force }) =>
                create.mutate(
                  { ...values, force },
                  {
                    onSuccess: ({ host, check }) => {
                      toast.add({
                        title: "Host added",
                        description: check.ok
                          ? `${host.name}: Proxmox VE ${check.version}.`
                          : `${host.name} was saved without a working connection.`,
                        type: check.ok ? "success" : "warning",
                      })
                      void navigate(`/admin/hosts/${host.id}`, {
                        replace: true,
                      })
                    },
                  }
                )
              }
              footer={() => (
                <Button variant="outline" render={<Link to="/admin/hosts" />}>
                  Cancel
                </Button>
              )}
            />
          </CardContent>
        </Card>
      </div>
    </>
  )
}

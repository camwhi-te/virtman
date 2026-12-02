import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { toast } from "@/components/ui/toast"
import { formatDateTime, timeAgo } from "@/lib/format"
import { useUpdateHost, type Host, type HostChanges } from "./api"
import { EnabledBadge, HealthBadge, TagList } from "./host-badges"
import { HostForm, type HostFormSubmit } from "./host-form"

export function HostOverview({ host }: { host: Host }) {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      {/* Keyed by updatedAt: a saved change (or one made elsewhere) resets the form. */}
      <SettingsCard key={host.updatedAt} host={host} />
      <div className="flex flex-col gap-6">
        <ConnectionCard host={host} />
        <RecordCard host={host} />
      </div>
    </div>
  )
}

/** Only what differs from the host is sent, so an unchanged address isn't re-checked. */
function changesFrom(host: Host, values: HostFormSubmit): HostChanges {
  const changes: HostChanges = {}
  if (values.name !== host.name) changes.name = values.name
  if (
    values.url !== host.url &&
    values.url !== host.url.replace(/^https:\/\//, "")
  )
    changes.url = values.url
  if (values.tokenId !== host.tokenId) changes.tokenId = values.tokenId
  if (values.tokenSecret) changes.tokenSecret = values.tokenSecret
  const fp = values.fingerprint?.replace(/[:\s]/g, "").toUpperCase() ?? null
  if (fp !== (host.fingerprint?.replace(/:/g, "") ?? null))
    changes.fingerprint = values.fingerprint
  if (values.notes !== host.notes) changes.notes = values.notes
  if (values.tags.join(",") !== host.tags.join(",")) changes.tags = values.tags
  return changes
}

function SettingsCard({ host }: { host: Host }) {
  const update = useUpdateHost(host.id)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Settings</CardTitle>
        <CardDescription>
          Changing the address, token or certificate checks the connection again
          before saving.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <HostForm
          host={host}
          pending={update.isPending}
          error={update.error}
          submitLabel="Save changes"
          onSubmit={(values, { force }) => {
            const changes = changesFrom(host, values)
            if (!Object.keys(changes).length) {
              toast.add({
                title: "Nothing to save",
                description: "No setting was changed.",
              })
              return
            }
            update.mutate(
              { ...changes, force },
              {
                onSuccess: ({ check }) =>
                  toast.add({
                    title: "Changes saved",
                    description: check
                      ? check.ok
                        ? `Connected: Proxmox VE ${check.version}.`
                        : `Saved without a working connection: ${check.message}.`
                      : undefined,
                    type: check && !check.ok ? "warning" : "success",
                  }),
              }
            )
          }}
          footer={({ reset }) => (
            <Button
              type="reset"
              variant="ghost"
              disabled={update.isPending}
              onClick={() => {
                reset()
                update.reset()
              }}
            >
              Discard
            </Button>
          )}
        />
      </CardContent>
    </Card>
  )
}

function Facts({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] items-start gap-x-6 gap-y-3 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

const dash = <span className="text-muted-foreground">—</span>

function ConnectionCard({ host }: { host: Host }) {
  const rows: [string, React.ReactNode][] = [
    ["Connection", <HealthBadge key="h" host={host} />],
    [
      "Last checked",
      host.lastCheckAt ? (
        <time
          key="t"
          dateTime={host.lastCheckAt}
          title={formatDateTime(host.lastCheckAt)}
        >
          {timeAgo(host.lastCheckAt)}
        </time>
      ) : (
        "Never"
      ),
    ],
  ]
  if (host.lastCheckOk === false) {
    rows.push([
      "Error",
      <span key="e" className="text-destructive">
        {host.lastCheckError}
      </span>,
    ])
  }
  rows.push(
    ["Proxmox VE", host.pveVersion ?? dash],
    [
      "Node",
      host.nodeName ? (
        <span key="n" translate="no">
          {host.nodeName}
        </span>
      ) : (
        dash
      ),
    ],
    [
      "Cluster",
      host.clusterName ? (
        <span key="c" translate="no">
          {host.clusterName}
        </span>
      ) : (
        "Not in a cluster, or unknown"
      ),
    ],
    [
      "Certificate",
      host.fingerprint ? (
        <span key="f" className="flex flex-col gap-1">
          <span>Pinned</span>
          <code
            translate="no"
            className="font-mono text-xs break-all text-muted-foreground"
          >
            {host.fingerprint}
          </code>
        </span>
      ) : (
        "Must be trusted by a CA"
      ),
    ]
  )
  return (
    <Card>
      <CardHeader>
        <CardTitle>Connection</CardTitle>
        <CardDescription>
          From the last check. Values stay from the last successful one.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Facts rows={rows} />
      </CardContent>
    </Card>
  )
}

function RecordCard({ host }: { host: Host }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Record</CardTitle>
      </CardHeader>
      <CardContent>
        <Facts
          rows={[
            ["Status", <EnabledBadge key="s" enabled={host.enabled} />],
            ["Tags", <TagList key="t" tags={host.tags} />],
            [
              "Token ID",
              <code
                key="k"
                translate="no"
                className="font-mono text-xs break-all"
              >
                {host.tokenId}
              </code>,
            ],
            [
              "Added",
              <time key="c" dateTime={host.createdAt}>
                {formatDateTime(host.createdAt)}
              </time>,
            ],
            [
              "Last changed",
              <time key="u" dateTime={host.updatedAt}>
                {formatDateTime(host.updatedAt)}
              </time>,
            ],
            [
              "Host ID",
              <code
                key="i"
                translate="no"
                className="font-mono text-xs break-all"
              >
                {host.id}
              </code>,
            ],
          ]}
        />
      </CardContent>
    </Card>
  )
}

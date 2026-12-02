import { CheckCircle2Icon, DownloadIcon, FileUpIcon } from "lucide-react"
import { useId, useRef, useState } from "react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { formatDateTime } from "@/lib/format"
import type { HostFormSubmit } from "./host-form"
import {
  enrolmentSchema,
  normalizeTag,
  TAG_PATTERN,
  type Enrolment,
} from "./schemas"

const SCRIPT_URL = "/api/admin/hosts/enrol-script"
const MAX_FILE_BYTES = 64 * 1024

/** An enrolment file's JSON → form values, or a sentence saying what's wrong with it. */
export function parseEnrolment(
  text: string
): { ok: true; file: Enrolment } | { ok: false; error: string } {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return {
      ok: false,
      error:
        "That isn't valid JSON. Paste the whole output of pve-enroll.sh, from { to }.",
    }
  }
  const result = enrolmentSchema.safeParse(json)
  if (!result.success)
    return {
      ok: false,
      error: result.error.issues[0]?.message ?? "That file can't be used.",
    }
  return { ok: true, file: result.data }
}

export function enrolmentToForm(file: Enrolment): Partial<HostFormSubmit> {
  return {
    name: file.name,
    url: file.url,
    tokenId: file.tokenId,
    tokenSecret: file.tokenSecret,
    fingerprint: file.fingerprint ?? null,
    tags: [
      ...new Set(
        (file.tags ?? []).map(normalizeTag).filter((t) => TAG_PATTERN.test(t))
      ),
    ].sort(),
    notes: file.notes ?? null,
  }
}

/**
 * "Import from the node": download pve-enroll.sh, run it on the node, then
 * upload or paste its JSON here to fill in the form below.
 */
export function EnrolmentImport({
  onImport,
}: {
  onImport: (file: Enrolment) => void
}) {
  const textId = useId()
  const fileInput = useRef<HTMLInputElement>(null)
  const [text, setText] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [imported, setImported] = useState<Enrolment | null>(null)

  const apply = (raw: string) => {
    const parsed = parseEnrolment(raw)
    if (!parsed.ok) {
      setError(parsed.error)
      setImported(null)
      return
    }
    setError(null)
    setImported(parsed.file)
    // The secret shouldn't linger in a text box once it's in the form.
    setText("")
    onImport(parsed.file)
  }

  const upload = async (file: File | undefined) => {
    if (!file) return
    if (file.size > MAX_FILE_BYTES) {
      setError("That file is too big to be an enrolment file.")
      return
    }
    apply(await file.text())
    if (fileInput.current) fileInput.current.value = ""
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Import from the node</CardTitle>
        <CardDescription>
          Skip the typing: a script on the node creates an API token for virtman
          and prints everything below as JSON.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm">
          <li>
            <span className="flex flex-wrap items-center gap-2">
              Download the script and copy it to the node.
              <Button
                variant="outline"
                size="sm"
                render={<a href={SCRIPT_URL} download="pve-enroll.sh" />}
              >
                <DownloadIcon data-icon="inline-start" />
                pve-enroll.sh
              </Button>
            </span>
          </li>
          <li>
            Run it as root. Add <code className="font-mono text-xs">--tag</code>{" "}
            for tags, or <code className="font-mono text-xs">--url</code> if
            virtman reaches the node by another address:
            <pre className="mt-1.5 overflow-x-auto rounded-md bg-muted px-3 py-2 font-mono text-xs">
              <code translate="no">
                bash pve-enroll.sh --tag prod -o virtman.json
              </code>
            </pre>
          </li>
          <li>
            Upload or paste the file here, check the details, then add the host.
            Delete the file afterwards: it holds the token secret.
          </li>
        </ol>

        <div className="flex flex-col gap-3">
          <div>
            <input
              ref={fileInput}
              type="file"
              accept=".json,application/json"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => void upload(e.target.files?.[0])}
            />
            <Button
              variant="secondary"
              onClick={() => fileInput.current?.click()}
            >
              <FileUpIcon data-icon="inline-start" />
              Upload .json
            </Button>
          </div>
          <Field data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor={textId}>Or paste it</FieldLabel>
            <Textarea
              id={textId}
              value={text}
              onChange={(e) => {
                setText(e.target.value)
                if (error) setError(null)
              }}
              rows={5}
              spellCheck={false}
              autoComplete="off"
              placeholder={'{\n  "format" : "virtman-host/1",\n  …\n}'}
              className="max-h-64 font-mono text-xs"
              aria-invalid={error ? true : undefined}
              aria-describedby={`${textId}-help`}
            />
            {error ? (
              <FieldError id={`${textId}-help`}>{error}</FieldError>
            ) : (
              <FieldDescription id={`${textId}-help`}>
                Nothing is sent until you add the host.
              </FieldDescription>
            )}
          </Field>
          <div>
            <Button
              variant="outline"
              disabled={!text.trim()}
              onClick={() => apply(text)}
            >
              Fill in the form
            </Button>
          </div>
        </div>

        {imported ? (
          <Alert aria-live="polite">
            <CheckCircle2Icon className="text-online" />
            <AlertTitle>
              Filled in from {imported.node ?? imported.name}
            </AlertTitle>
            <AlertDescription>
              {[
                imported.pveVersion
                  ? `Proxmox VE ${imported.pveVersion}`
                  : null,
                imported.generatedAt
                  ? `generated ${formatDateTime(imported.generatedAt)}`
                  : null,
              ]
                .filter(Boolean)
                .join(", ")}
              {imported.pveVersion || imported.generatedAt ? ". " : ""}
              Check the details below, then add the host.
            </AlertDescription>
          </Alert>
        ) : null}
      </CardContent>
    </Card>
  )
}

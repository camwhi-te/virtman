import { CircleAlertIcon, ShieldAlertIcon, ShieldCheckIcon } from "lucide-react"
import { useId, useRef, useState, type ReactNode } from "react"

import { PasswordField, TextField } from "@/components/form/form-field"
import { FormAlert } from "@/components/form/form-alert"
import { SubmitButton } from "@/components/form/submit-button"
import { useSchemaForm } from "@/components/form/use-schema-form"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { formatDate } from "@/lib/format"
import { describeAdminError, isConflict } from "../describe-error"
import {
  failedCheck,
  useFetchCertificate,
  type Certificate,
  type FailedCheck,
  type Host,
} from "./api"
import { hostFormSchema } from "./schemas"
import { TagInput } from "./tag-input"

/** What the form submits; `tokenSecret` is "" when editing and left blank (keep the stored one). */
export interface HostFormSubmit {
  name: string
  url: string
  tokenId: string
  tokenSecret: string
  fingerprint: string | null
  notes: string | null
  tags: string[]
}

/**
 * A host's settings, for adding one (`host` absent, optionally prefilled
 * from `initial`, e.g. an imported enrolment file) or editing one.
 *
 * The server checks the connection before saving. When that fails, the
 * reason shows here with a way on: pin the certificate it presented (a
 * Proxmox node's own certificate is self-signed), or save anyway.
 */
export function HostForm({
  host,
  initial,
  pending,
  error,
  onSubmit,
  submitLabel,
  footer,
}: {
  host?: Host
  /** Starting values when adding. Remount (change the key) to apply new ones. */
  initial?: Partial<HostFormSubmit>
  pending: boolean
  error: unknown
  onSubmit: (values: HostFormSubmit, options: { force: boolean }) => void
  submitLabel: string
  /** Extra buttons beside the submit button (Cancel, Discard). */
  footer?: (state: { reset: () => void }) => ReactNode
}) {
  const editing = !!host
  const start: Partial<HostFormSubmit> = host ?? initial ?? {}
  const [url, setUrl] = useState(start.url ?? "")
  const [fingerprint, setFingerprint] = useState(start.fingerprint ?? "")
  const [tags, setTags] = useState<string[]>(start.tags ?? [])
  const last = useRef<HostFormSubmit | null>(null)

  const { errors, formProps } = useSchemaForm(
    hostFormSchema({ secretRequired: !editing }),
    (values) => {
      const submit: HostFormSubmit = {
        ...values,
        fingerprint: values.fingerprint || null,
        notes: values.notes.trim() || null,
        tags,
      }
      last.current = submit
      onSubmit(submit, { force: false })
    }
  )

  const check = failedCheck(error)
  const resubmit = (changes: Partial<HostFormSubmit>, force: boolean) => {
    if (!last.current) return
    last.current = { ...last.current, ...changes }
    onSubmit(last.current, { force })
  }
  const reset = () => {
    setUrl(start.url ?? "")
    setFingerprint(start.fingerprint ?? "")
    setTags(start.tags ?? [])
  }

  return (
    <form {...formProps}>
      <FieldGroup>
        {check ? (
          <CheckFailure
            check={check}
            pending={pending}
            onPin={(fp) => {
              setFingerprint(fp)
              resubmit({ fingerprint: fp }, false)
            }}
            onForce={() => resubmit({}, true)}
          />
        ) : (
          <FormAlert>
            {error && !(isConflict(error) && errors.name)
              ? describeAdminError(error, "host")
              : null}
          </FormAlert>
        )}

        <TextField
          name="name"
          label="Name"
          defaultValue={start.name}
          autoComplete="off"
          placeholder="pve1"
          error={
            errors.name ??
            (isConflict(error)
              ? "Another host already has this name."
              : undefined)
          }
          description="What virtman calls it. Usually the node's own name."
        />
        <TextField
          name="url"
          label="API address"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="pve1.example.com:8006"
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          inputMode="url"
          error={errors.url}
          description="Hostname or IP, with the port if it isn't 8006. https:// is assumed."
        />
        <TextField
          name="tokenId"
          label="API token ID"
          defaultValue={start.tokenId}
          placeholder="root@pam!virtman"
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          translate="no"
          className="font-mono"
          error={errors.tokenId}
          description={
            <>
              In Proxmox: Datacenter → Permissions → API Tokens, or{" "}
              <code className="font-mono text-xs">
                pveum user token add root@pam virtman --privsep 0
              </code>
            </>
          }
        />
        <PasswordField
          name="tokenSecret"
          label={editing ? "New token secret" : "API token secret"}
          defaultValue={editing ? undefined : start.tokenSecret}
          autoComplete="new-password"
          placeholder={
            editing
              ? "Leave blank to keep the current secret"
              : "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
          }
          className="font-mono"
          error={errors.tokenSecret}
          description={
            editing
              ? "Stored encrypted and never shown again. Enter one only to replace it."
              : "Shown once by Proxmox when the token is made. Stored encrypted; never shown again."
          }
        />
        <FingerprintField
          url={url}
          value={fingerprint}
          onChange={setFingerprint}
          error={errors.fingerprint}
        />
        <TagInput value={tags} onChange={setTags} />
        <NotesField defaultValue={start.notes ?? ""} error={errors.notes} />

        <div className="flex flex-wrap justify-end gap-2">
          {footer?.({ reset })}
          <SubmitButton pending={pending} size="default">
            {submitLabel}
          </SubmitButton>
        </div>
      </FieldGroup>
    </form>
  )
}

/** Why the connection check failed, and what can be done about it. */
function CheckFailure({
  check,
  pending,
  onPin,
  onForce,
}: {
  check: FailedCheck
  pending: boolean
  onPin: (fingerprint: string) => void
  onForce: () => void
}) {
  const certificateProblem =
    (check.code === "tls-untrusted" || check.code === "fingerprint-mismatch") &&
    check.fingerprint
  return (
    <Alert variant="destructive" role="alert">
      {certificateProblem ? <ShieldAlertIcon /> : <CircleAlertIcon />}
      <AlertTitle>
        {check.code === "tls-untrusted"
          ? "The certificate isn't trusted yet"
          : check.code === "fingerprint-mismatch"
            ? "The certificate has changed"
            : "Couldn't connect, so nothing was saved"}
      </AlertTitle>
      <AlertDescription className="flex flex-col gap-3">
        <p>{check.message}.</p>
        {certificateProblem ? (
          <>
            <p>
              {check.code === "tls-untrusted"
                ? "Proxmox nodes use a self-signed certificate by default. If this fingerprint matches the node's, pin it to trust exactly this certificate:"
                : "If the node's certificate was renewed or replaced on purpose, pin the new one:"}
            </p>
            <code
              translate="no"
              className="block rounded-md bg-muted px-2 py-1.5 font-mono text-xs break-all text-foreground"
            >
              {check.fingerprint}
            </code>
            <p className="text-xs">
              Compare it on the node: Datacenter → node → System → Certificates,
              or{" "}
              <code className="font-mono">
                openssl x509 -in /etc/pve/local/pve-ssl.pem -noout -fingerprint
                -sha256
              </code>
            </p>
          </>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {certificateProblem ? (
            <Button
              type="button"
              size="sm"
              disabled={pending}
              onClick={() => onPin(check.fingerprint!)}
            >
              {pending ? <Spinner data-icon="inline-start" /> : null}
              Pin and save
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={onForce}
          >
            Save anyway
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  )
}

/** The pinned certificate fingerprint, with a button to fetch the one the address presents. */
function FingerprintField({
  url,
  value,
  onChange,
  error,
}: {
  url: string
  value: string
  onChange: (value: string) => void
  error?: string
}) {
  const id = useId()
  const fetchCert = useFetchCertificate()
  const [cert, setCert] = useState<Certificate | null>(null)

  const fetchNow = () => {
    setCert(null)
    fetchCert.mutate(url, { onSuccess: setCert })
  }
  const pinned = !!value.trim()

  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>Pinned certificate (SHA-256)</FieldLabel>
      <InputGroup>
        <InputGroupInput
          id={id}
          name="fingerprint"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Blank: the certificate must be trusted by a CA"
          spellCheck={false}
          autoCapitalize="none"
          autoComplete="off"
          translate="no"
          className="font-mono text-xs"
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-help`}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="xs"
            variant="secondary"
            disabled={!url.trim() || fetchCert.isPending}
            onClick={fetchNow}
          >
            {fetchCert.isPending ? <Spinner /> : null}
            Fetch
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {error ? (
        <FieldError id={`${id}-help`}>{error}</FieldError>
      ) : (
        <FieldDescription id={`${id}-help`}>
          {pinned
            ? "Only a certificate with exactly this fingerprint is accepted, whoever signed it."
            : "Fetch reads the certificate the address presents (nothing else is sent) so you can check it and pin it."}
        </FieldDescription>
      )}
      {fetchCert.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {describeAdminError(fetchCert.error, "host")}
        </p>
      ) : null}
      {cert ? (
        <div
          className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3 text-sm"
          aria-live="polite"
        >
          <p className="flex items-center gap-2 font-medium">
            {cert.trusted ? (
              <ShieldCheckIcon
                className="size-4 text-online"
                aria-hidden="true"
              />
            ) : (
              <ShieldAlertIcon
                className="size-4 text-signal"
                aria-hidden="true"
              />
            )}
            {cert.trusted
              ? "Trusted by a certificate authority: no pin needed"
              : "Not trusted by a certificate authority"}
          </p>
          <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs">
            <dt className="text-muted-foreground">Subject</dt>
            <dd className="break-all">{cert.subject ?? "—"}</dd>
            <dt className="text-muted-foreground">Issuer</dt>
            <dd className="break-all">{cert.issuer ?? "—"}</dd>
            <dt className="text-muted-foreground">Valid</dt>
            <dd>
              {formatDate(cert.validFrom)} – {formatDate(cert.validTo)}
            </dd>
            <dt className="text-muted-foreground">SHA-256</dt>
            <dd translate="no" className="font-mono break-all">
              {cert.fingerprint}
            </dd>
          </dl>
          {value.trim().toUpperCase() === cert.fingerprint ? (
            <p className="text-xs text-muted-foreground">
              This is the pinned certificate.
            </p>
          ) : (
            <div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onChange(cert.fingerprint)}
              >
                Use this fingerprint
              </Button>
            </div>
          )}
        </div>
      ) : null}
    </Field>
  )
}

function NotesField({
  defaultValue,
  error,
}: {
  defaultValue: string
  error?: string
}) {
  const id = useId()
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>Notes</FieldLabel>
      <Textarea
        id={id}
        name="notes"
        defaultValue={defaultValue}
        rows={3}
        placeholder="Rack, contacts, anything worth knowing"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
    </Field>
  )
}

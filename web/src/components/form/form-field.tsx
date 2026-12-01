import { useId, type ComponentProps, type ReactNode } from "react"

import { PasswordInput } from "@/components/form/password-input"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"

interface FieldShellProps {
  label: ReactNode
  /** Shown under the control when present; marks the field invalid. */
  error?: ReactNode
  /** Help text, shown when there's no error. */
  description?: ReactNode
}

/** Ids that tie a control to its label, error and help text. */
function useFieldIds() {
  const id = useId()
  return { id, errorId: `${id}-error`, descriptionId: `${id}-description` }
}

function controlA11y(
  ids: ReturnType<typeof useFieldIds>,
  { error, description }: Pick<FieldShellProps, "error" | "description">
) {
  return {
    id: ids.id,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? ids.errorId : description ? ids.descriptionId : undefined,
  }
}

function FieldShell({
  label,
  error,
  description,
  ids,
  children,
}: FieldShellProps & { ids: ReturnType<typeof useFieldIds>; children: ReactNode }) {
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={ids.id}>{label}</FieldLabel>
      {children}
      {error ? (
        <FieldError id={ids.errorId}>{error}</FieldError>
      ) : description ? (
        <FieldDescription id={ids.descriptionId}>{description}</FieldDescription>
      ) : null}
    </Field>
  )
}

type InputProps = Omit<ComponentProps<typeof Input>, "id">

/** A labelled text input (text, email, url, ...) with its error and help text. */
export function TextField({ label, error, description, ...props }: FieldShellProps & InputProps) {
  const ids = useFieldIds()
  return (
    <FieldShell ids={ids} label={label} error={error} description={description}>
      <Input {...props} {...controlA11y(ids, { error, description })} />
    </FieldShell>
  )
}

/** An email field: the right keyboard, autofill and no autocorrect. */
export function EmailField(props: FieldShellProps & Omit<InputProps, "type">) {
  return (
    <TextField
      type="email"
      inputMode="email"
      spellCheck={false}
      autoCapitalize="none"
      {...props}
    />
  )
}

/** A labelled password input with a show/hide button. */
export function PasswordField({
  label,
  error,
  description,
  ...props
}: FieldShellProps & Omit<ComponentProps<typeof PasswordInput>, "id">) {
  const ids = useFieldIds()
  return (
    <FieldShell ids={ids} label={label} error={error} description={description}>
      <PasswordInput {...props} {...controlA11y(ids, { error, description })} />
    </FieldShell>
  )
}

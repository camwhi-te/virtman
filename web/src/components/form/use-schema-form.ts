import { useRef, useState, type FormEvent } from "react"
import type { z } from "zod"

export type FieldErrors = Partial<Record<string, string>>

/**
 * Validates a form's fields with a schema on submit. On failure it records
 * each field's first error and focuses the first invalid field; on success it
 * calls `onValid` with the parsed values, and helpers for errors the server
 * reports later.
 */
export function useSchemaForm<S extends z.ZodType>(
  schema: S,
  onValid: (values: z.infer<S>, helpers: { setFieldError: (name: string, message: string) => void }) => void
) {
  const formRef = useRef<HTMLFormElement>(null)
  const [errors, setErrors] = useState<FieldErrors>({})

  const focusField = (name: string) => {
    const element = formRef.current?.elements.namedItem(name)
    if (element instanceof HTMLElement) element.focus()
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const parsed = schema.safeParse(Object.fromEntries(new FormData(event.currentTarget)))
    if (!parsed.success) {
      const next: FieldErrors = {}
      for (const issue of parsed.error.issues) {
        const name = String(issue.path[0] ?? "form")
        next[name] ??= issue.message
      }
      setErrors(next)
      const first = Object.keys(next)[0]
      if (first) focusField(first)
      return
    }
    setErrors({})
    onValid(parsed.data, { setFieldError })
  }

  /** Records an error the server reported for one field, and focuses it. */
  function setFieldError(name: string, message: string) {
    setErrors((current) => ({ ...current, [name]: message }))
    focusField(name)
  }

  return {
    errors,
    formProps: { ref: formRef, noValidate: true, onSubmit },
  }
}

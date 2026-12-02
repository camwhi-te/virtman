import { XIcon } from "lucide-react"
import { useId, useState, type KeyboardEvent } from "react"

import { Badge } from "@/components/ui/badge"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { cn } from "@/lib/utils"
import { useHostTags } from "./api"
import { normalizeTag, TAG_PATTERN } from "./schemas"

const MAX_TAGS = 20

/**
 * Tags as chips: type and press Enter (or a comma) to add one, Backspace on
 * an empty box removes the last. Tags already used on other hosts are
 * suggested. Not a form field: the parent holds the list.
 */
export function TagInput({
  value,
  onChange,
}: {
  value: string[]
  onChange: (tags: string[]) => void
}) {
  const id = useId()
  const [draft, setDraft] = useState("")
  const [error, setError] = useState<string | null>(null)
  const known = useHostTags()

  const add = (raw: string) => {
    const tag = normalizeTag(raw)
    if (!tag) return true
    if (!TAG_PATTERN.test(tag)) {
      setError(
        "Tags are letters, digits, . _ and -, starting with a letter or digit."
      )
      return false
    }
    if (!value.includes(tag)) {
      if (value.length >= MAX_TAGS) {
        setError(`At most ${MAX_TAGS} tags.`)
        return false
      }
      onChange([...value, tag].sort())
    }
    setError(null)
    setDraft("")
    return true
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault() // Enter would submit the form
      add(draft)
    } else if (event.key === "Backspace" && !draft && value.length) {
      onChange(value.slice(0, -1))
    }
  }

  const suggestions = (known.data ?? []).filter((t) => !value.includes(t.tag))

  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>Tags</FieldLabel>
      <div
        className={cn(
          "flex min-h-9 w-full flex-wrap items-center gap-1.5 rounded-lg border border-input bg-transparent px-2 py-1.5 transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30",
          error && "border-destructive ring-3 ring-destructive/20"
        )}
      >
        {value.map((tag) => (
          <Badge key={tag} variant="secondary" className="gap-1 pr-1 font-mono">
            {tag}
            <button
              type="button"
              className="rounded-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              aria-label={`Remove tag ${tag}`}
              onClick={() => onChange(value.filter((t) => t !== tag))}
            >
              <XIcon className="size-3" />
            </button>
          </Badge>
        ))}
        <input
          id={id}
          list={`${id}-known`}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value)
            if (error) setError(null)
          }}
          onKeyDown={onKeyDown}
          onBlur={() => add(draft)}
          placeholder={value.length ? "" : "prod, lon1, gpu…"}
          spellCheck={false}
          autoCapitalize="none"
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-help`}
          className="min-w-24 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm"
        />
        <datalist id={`${id}-known`}>
          {suggestions.map((t) => (
            <option key={t.tag} value={t.tag} />
          ))}
        </datalist>
      </div>
      {error ? (
        <FieldError id={`${id}-help`}>{error}</FieldError>
      ) : (
        <FieldDescription id={`${id}-help`}>
          Group hosts by site, purpose or hardware. Press Enter to add.
        </FieldDescription>
      )}
    </Field>
  )
}

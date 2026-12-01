import { useId } from "react"

import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { UserRole } from "@/features/auth/api"

export const ROLE_ITEMS = [
  { value: "user", label: "User" },
  { value: "admin", label: "Admin" },
] as const

const DESCRIPTIONS: Record<UserRole, string> = {
  user: "Uses the client area: their account, machines.",
  admin: "Everything, including this admin area.",
}

/** The role select inside a form: submits as `role`, like an input. */
export function RoleField({
  value,
  onChange,
  disabled,
  disabledReason,
}: {
  value: UserRole
  onChange: (role: UserRole) => void
  disabled?: boolean
  disabledReason?: string
}) {
  const id = useId()
  return (
    <Field>
      <FieldLabel htmlFor={id}>Role</FieldLabel>
      <Select
        name="role"
        items={ROLE_ITEMS}
        value={value}
        disabled={disabled}
        onValueChange={(next) => next && onChange(next)}
      >
        <SelectTrigger id={id} className="w-full" aria-describedby={`${id}-description`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {ROLE_ITEMS.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldDescription id={`${id}-description`}>{disabledReason ?? DESCRIPTIONS[value]}</FieldDescription>
    </Field>
  )
}

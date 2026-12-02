import { CheckIcon, SearchIcon, UserIcon } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"

import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"
import { useAdminUsers } from "./api"

export interface PickedUser {
  id: string
  email: string
}

const SHOWN = 6

/**
 * Choose a user by searching their email: a search box over a short list of
 * matches. Used wherever something is given to a user (a VM's owner).
 */
export function UserPicker({
  value,
  onChange,
  invalid,
  describedBy,
  label = "Search users by email",
}: {
  value: PickedUser | null
  onChange: (user: PickedUser) => void
  invalid?: boolean
  describedBy?: string
  label?: string
}) {
  const [draft, setDraft] = useState("")
  const [search, setSearch] = useState("")
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const users = useAdminUsers({ search: search || undefined, pageSize: SHOWN, sort: "email", order: "asc", status: "active" })
  const listId = useId()

  const items = users.data?.items ?? []
  const more = (users.data?.total ?? 0) - items.length

  return (
    <div className="flex flex-col gap-2">
      <InputGroup>
        <InputGroupAddon>{users.isFetching ? <Spinner /> : <SearchIcon />}</InputGroupAddon>
        <InputGroupInput
          type="search"
          aria-label={label}
          aria-controls={listId}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          placeholder="Search email…"
          value={draft}
          spellCheck={false}
          autoCapitalize="none"
          autoComplete="off"
          onChange={(e) => {
            const next = e.target.value
            setDraft(next)
            clearTimeout(timer.current)
            timer.current = setTimeout(() => setSearch(next.trim()), 250)
          }}
          // Enter picks the only match instead of submitting the form.
          onKeyDown={(e) => {
            if (e.key !== "Enter") return
            e.preventDefault()
            if (items.length === 1) onChange(items[0])
          }}
        />
      </InputGroup>
      <ul id={listId} aria-label="Matching users" className="flex flex-col overflow-hidden rounded-md border">
        {users.isPending ? (
          <li className="px-3 py-2 text-sm text-muted-foreground">Loading users…</li>
        ) : users.isError ? (
          <li className="px-3 py-2 text-sm text-destructive">Users couldn't be loaded.</li>
        ) : !items.length ? (
          <li className="px-3 py-2 text-sm text-muted-foreground">No active user matches.</li>
        ) : (
          items.map((user) => {
            const selected = value?.id === user.id
            return (
              <li key={user.id} className="border-b last:border-b-0">
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onChange({ id: user.id, email: user.email })}
                  className={cn(
                    "flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none",
                    selected && "bg-muted font-medium"
                  )}
                >
                  <UserIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{user.email}</span>
                  {user.role === "admin" ? <span className="text-xs text-muted-foreground">admin</span> : null}
                  {selected ? <CheckIcon className="size-4 shrink-0" aria-hidden="true" /> : null}
                </button>
              </li>
            )
          })
        )}
        {more > 0 ? (
          <li className="border-t px-3 py-1.5 text-xs text-muted-foreground">
            {`${more} more: type more of the email to narrow it down.`}
          </li>
        ) : null}
      </ul>
    </div>
  )
}

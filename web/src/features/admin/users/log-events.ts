/** How a log_* event reads in the UI, and whether it's worth noticing. */
export interface EventInfo {
  label: string
  tone: "neutral" | "good" | "warn" | "bad"
}

export const SESSION_EVENTS: Record<string, EventInfo> = {
  "sign-in": { label: "Signed in", tone: "good" },
  "sign-in-failed": { label: "Sign-in failed", tone: "bad" },
  "sign-out": { label: "Signed out", tone: "neutral" },
  "sign-out-everywhere": { label: "Signed out everywhere", tone: "neutral" },
  "sessions-revoked": { label: "Sessions ended", tone: "warn" },
  register: { label: "Registered", tone: "good" },
}

export const AUDIT_EVENTS: Record<string, EventInfo> = {
  created: { label: "Created", tone: "good" },
  updated: { label: "Updated", tone: "neutral" },
  "password-changed": { label: "Password changed", tone: "warn" },
  "sessions-revoked": { label: "Signed out everywhere", tone: "warn" },
  "session-revoked": { label: "Session ended", tone: "warn" },
  deleted: { label: "Deleted", tone: "bad" },
}

const REASONS: Record<string, string> = {
  "unknown-email": "Unknown email",
  "wrong-password": "Wrong password",
  "no-password": "Account has no password",
  disabled: "Account disabled",
  "password-changed": "Password changed",
  "revoked-by-admin": "Ended by an admin",
}

export const describeReason = (reason: string) => REASONS[reason] ?? reason

export function eventInfo(events: Record<string, EventInfo>, event: string): EventInfo {
  return events[event] ?? { label: event, tone: "neutral" }
}

export const eventOptions = (events: Record<string, EventInfo>) =>
  Object.entries(events).map(([value, { label }]) => ({ value, label }))

const FIELD_LABELS: Record<string, string> = { email: "Email", role: "Role", disabled: "Disabled" }

/** `{ role: { from: "user", to: "admin" } }` → ["Role: user → admin"]. */
export function describeChanges(details: Record<string, unknown> | null): string[] {
  if (!details) return []
  const lines: string[] = []
  for (const [field, value] of Object.entries(details)) {
    const label = FIELD_LABELS[field] ?? field
    if (value && typeof value === "object" && "to" in value) {
      const { from, to } = value as { from: unknown; to: unknown }
      lines.push(from === null || from === undefined ? `${label}: ${show(to)}` : `${label}: ${show(from)} → ${show(to)}`)
    } else if (field === "reason" && typeof value === "string") {
      lines.push(describeReason(value))
    } else {
      lines.push(`${label}: ${show(value)}`)
    }
  }
  return lines
}

function show(value: unknown): string {
  if (typeof value === "boolean") return value ? "yes" : "no"
  if (typeof value === "string" || typeof value === "number") return String(value)
  return JSON.stringify(value)
}

import { ApiError, NetworkError } from "@/lib/api"

/** A sentence for a failed admin action: the server's own message for 400/409, which says what to fix. */
export function describeAdminError(error: unknown): string {
  if (error instanceof NetworkError) return error.message
  if (error instanceof ApiError) {
    if (error.status === 403) return "You no longer have admin access."
    if (error.status === 404) return "That user no longer exists."
    if (error.status === 429) return "Too many requests. Wait a minute, then try again."
    if ((error.status === 400 || error.status === 409) && error.messages.length) {
      return error.messages.join(" ")
    }
  }
  return "Something went wrong on the server. Try again in a moment."
}

export const isConflict = (error: unknown) => error instanceof ApiError && error.status === 409

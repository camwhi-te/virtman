import { ApiError, NetworkError } from "@/lib/api"

/**
 * A sentence for a failed admin action: the server's own message for
 * 400/409/422, which says what to fix. `noun` is what a 404 lost.
 */
export function describeAdminError(error: unknown, noun = "user"): string {
  if (error instanceof NetworkError) return error.message
  if (error instanceof ApiError) {
    if (error.status === 403) return "You no longer have admin access."
    if (error.status === 404) return `That ${noun} no longer exists.`
    if (error.status === 429) return "Too many requests. Wait a minute, then try again."
    // 502: a Proxmox node couldn't be reached; its message says how.
    if ([400, 409, 422, 502].includes(error.status) && error.messages.length) {
      return error.messages.join(" ")
    }
  }
  return "Something went wrong on the server. Try again in a moment."
}

export const isConflict = (error: unknown) => error instanceof ApiError && error.status === 409

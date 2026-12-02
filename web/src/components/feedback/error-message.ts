import { ApiError, NetworkError } from "@/lib/api"

/** What to tell the user about an error a section or page couldn't recover from. */
export function errorMessage(error: unknown): string {
  if (error instanceof NetworkError) return error.message
  if (error instanceof ApiError && error.status >= 500) {
    return "The server ran into a problem. Try again in a moment."
  }
  return "Something unexpected went wrong. Try again, and reload the page if it keeps happening."
}

/**
 * A sentence for a failed action: the server's own message for
 * 400/409/422/502, which says what to fix. `noun` is what a 404 lost;
 * `forbidden` is what a 403 means where the action was taken.
 */
export function describeActionError(
  error: unknown,
  { noun, forbidden }: { noun: string; forbidden: string }
): string {
  if (error instanceof NetworkError) return error.message
  if (error instanceof ApiError) {
    if (error.status === 403) return forbidden
    if (error.status === 404) return `That ${noun} no longer exists.`
    if (error.status === 429) return "Too many requests. Wait a minute, then try again."
    // 502: a Proxmox node couldn't be reached; its message says how.
    if ([400, 409, 422, 502].includes(error.status) && error.messages.length) {
      return error.messages.join(" ")
    }
  }
  return "Something went wrong on the server. Try again in a moment."
}

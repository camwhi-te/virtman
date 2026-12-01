import { ApiError, NetworkError } from "@/lib/api"

/** What to tell the user about an error a section or page couldn't recover from. */
export function errorMessage(error: unknown): string {
  if (error instanceof NetworkError) return error.message
  if (error instanceof ApiError && error.status >= 500) {
    return "The server ran into a problem. Try again in a moment."
  }
  return "Something unexpected went wrong. Try again, and reload the page if it keeps happening."
}

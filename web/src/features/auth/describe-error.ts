import { ApiError, NetworkError } from "@/lib/api"

/** A sentence telling the user what went wrong and what to do next. */
export function describeAuthError(error: unknown, on401: string): string {
  if (error instanceof NetworkError) return error.message
  if (error instanceof ApiError) {
    if (error.status === 401) return on401
    if (error.status === 429) return "Too many attempts. Wait a minute, then try again."
    if (error.status === 400 && error.messages.length) return error.messages.join(" ")
  }
  return "Something went wrong on the server. Try again in a moment."
}

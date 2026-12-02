import { describeActionError } from "@/components/feedback/error-message"
import { ApiError } from "@/lib/api"

/**
 * A sentence for a failed admin action: the server's own message for
 * 400/409/422, which says what to fix. `noun` is what a 404 lost.
 */
export function describeAdminError(error: unknown, noun = "user"): string {
  return describeActionError(error, { noun, forbidden: "You no longer have admin access." })
}

export const isConflict = (error: unknown) => error instanceof ApiError && error.status === 409

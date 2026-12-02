/** An error response from the API, with Nest's message(s). */
export class ApiError extends Error {
  readonly status: number
  readonly messages: string[]
  /** The parsed response body, for errors that carry more than a message (e.g. a 422's `check`). */
  readonly body: unknown

  constructor(status: number, messages: string[], body: unknown = null) {
    super(messages[0] ?? `Request failed (${status})`)
    this.name = "ApiError"
    this.status = status
    this.messages = messages
    this.body = body
  }
}

/** The server couldn't be reached at all. */
export class NetworkError extends Error {
  constructor() {
    super("Can't reach the server. Check your connection and try again.")
    this.name = "NetworkError"
  }
}

type Json = Record<string, unknown> | unknown[]

/**
 * Calls the API on the same origin. The session cookie travels with every
 * request; the app never sees or stores a token.
 */
export async function api<T = void>(
  path: string,
  { method = "GET", body }: { method?: string; body?: Json } = {}
): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      headers: body
        ? { "content-type": "application/json", accept: "application/json" }
        : { accept: "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new NetworkError()
  }

  if (response.status === 204) return undefined as T

  const data: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message = (data as { message?: unknown } | null)?.message
    const messages = Array.isArray(message)
      ? message.map(String)
      : typeof message === "string"
        ? [message]
        : []
    throw new ApiError(response.status, messages, data)
  }
  return data as T
}

export function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401
}

/** "?page=2&sort=email" from the values that are set; "" when none are. */
export function queryString(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value))
  }
  const s = search.toString()
  return s ? `?${s}` : ""
}

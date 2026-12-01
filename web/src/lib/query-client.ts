import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query"

import { clearSession } from "@/features/auth/api"
import { isUnauthorized } from "@/lib/api"

/**
 * A 401 from any request means the session ended (signed out elsewhere,
 * revoked, expired): drop the user, and the route guard sends them to sign in.
 */
function onError(error: unknown) {
  if (isUnauthorized(error)) clearSession(queryClient)
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError }),
  // A wrong password is a 401 too: harmless here, the user is already signed out.
  mutationCache: new MutationCache({ onError }),
  defaultOptions: {
    queries: {
      retry: (count, error) => !isUnauthorized(error) && count < 2,
      refetchOnWindowFocus: true,
    },
  },
})

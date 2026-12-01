import type React from "react"
import { createBrowserRouter, data } from "react-router"

import { RouteError } from "@/components/feedback/route-error"
import { AppLayout } from "@/components/layout/app-layout"
import { AuthLayout } from "@/components/layout/auth-layout"
import { RedirectIfSignedIn, RequireAuth } from "@/features/auth/guards"

// Each page is its own chunk, loaded when first visited.
const page = (load: () => Promise<{ default: React.ComponentType }>) => async () => ({
  Component: (await load()).default,
})

/*
 * Error boundaries, outermost first:
 * - the root route's errorElement: anything that escapes everything else;
 * - each page's errorElement: a crashed page, inside its layout (the header
 *   and navigation keep working);
 * - AsyncBoundary inside a page: one failed section, the rest of the page stays.
 */
export const router = createBrowserRouter([
  {
    errorElement: <RouteError />,
    children: [
      {
        element: <RedirectIfSignedIn />,
        children: [
          {
            element: <AuthLayout />,
            children: [
              { path: "sign-in", lazy: page(() => import("@/pages/sign-in")), errorElement: <RouteError /> },
              { path: "register", lazy: page(() => import("@/pages/register")), errorElement: <RouteError /> },
            ],
          },
        ],
      },
      {
        element: <RequireAuth />,
        children: [
          {
            element: <AppLayout />,
            children: [
              { index: true, lazy: page(() => import("@/pages/machines")), errorElement: <RouteError /> },
              { path: "account", lazy: page(() => import("@/pages/account")), errorElement: <RouteError /> },
              {
                path: "*",
                loader: () => {
                  throw data(null, { status: 404 })
                },
                errorElement: <RouteError />,
              },
            ],
          },
        ],
      },
    ],
  },
])

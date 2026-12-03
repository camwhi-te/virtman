import type React from "react"
import { createBrowserRouter, data, Navigate } from "react-router"

import { RouteError } from "@/components/feedback/route-error"
import { AdminLayout } from "@/components/layout/admin-layout"
import { AppLayout } from "@/components/layout/app-layout"
import { AuthLayout } from "@/components/layout/auth-layout"
import { RedirectIfSignedIn, RequireAdmin, RequireAuth } from "@/features/auth/guards"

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
            // The admin area: its own layout, admins only (the API enforces it too).
            path: "admin",
            element: <RequireAdmin />,
            children: [
              {
                element: <AdminLayout />,
                children: [
                  { index: true, element: <Navigate to="users" replace /> },
                  { path: "users", lazy: page(() => import("@/pages/admin/users")), errorElement: <RouteError /> },
                  { path: "users/:id", lazy: page(() => import("@/pages/admin/user")), errorElement: <RouteError /> },
                  { path: "hosts", lazy: page(() => import("@/pages/admin/hosts")), errorElement: <RouteError /> },
                  { path: "hosts/new", lazy: page(() => import("@/pages/admin/host-new")), errorElement: <RouteError /> },
                  { path: "hosts/:id", lazy: page(() => import("@/pages/admin/host")), errorElement: <RouteError /> },
                  { path: "vms", lazy: page(() => import("@/pages/admin/vms")), errorElement: <RouteError /> },
                  { path: "vms/new", lazy: page(() => import("@/pages/admin/vm-new")), errorElement: <RouteError /> },
                  { path: "vms/:id", lazy: page(() => import("@/pages/admin/vm")), errorElement: <RouteError /> },
                  { path: "billing", lazy: page(() => import("@/pages/admin/billing")), errorElement: <RouteError /> },
                  { path: "orders", lazy: page(() => import("@/pages/admin/orders")), errorElement: <RouteError /> },
                  { path: "orders/:id", lazy: page(() => import("@/pages/admin/order")), errorElement: <RouteError /> },
                  { path: "customers", lazy: page(() => import("@/pages/admin/customers")), errorElement: <RouteError /> },
                  { path: "customers/:id", lazy: page(() => import("@/pages/admin/customer")), errorElement: <RouteError /> },
                  { path: "subscriptions", lazy: page(() => import("@/pages/admin/subscriptions")), errorElement: <RouteError /> },
                  { path: "invoices", lazy: page(() => import("@/pages/admin/invoices")), errorElement: <RouteError /> },
                  { path: "payments", lazy: page(() => import("@/pages/admin/payments")), errorElement: <RouteError /> },
                  { path: "catalog", lazy: page(() => import("@/pages/admin/catalog")), errorElement: <RouteError /> },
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
          {
            // The client area: every signed-in user.
            element: <AppLayout />,
            children: [
              { index: true, lazy: page(() => import("@/pages/machines")), errorElement: <RouteError /> },
              { path: "machines/:id", lazy: page(() => import("@/pages/machine")), errorElement: <RouteError /> },
              { path: "order", lazy: page(() => import("@/pages/order")), errorElement: <RouteError /> },
              { path: "orders/:id", lazy: page(() => import("@/pages/order-status")), errorElement: <RouteError /> },
              { path: "billing", lazy: page(() => import("@/pages/billing")), errorElement: <RouteError /> },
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

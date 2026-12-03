import {
  ArrowLeftIcon,
  BanknoteIcon,
  ContactIcon,
  CreditCardIcon,
  FileTextIcon,
  MonitorIcon,
  PackageIcon,
  RepeatIcon,
  ServerIcon,
  ShoppingCartIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react"
import { Link, NavLink, Outlet } from "react-router"

import { Brand } from "@/components/brand"
import { UserMenu } from "@/components/layout/user-menu"
import { ThemeToggle } from "@/components/theme-toggle"
import { cn } from "@/lib/utils"

interface NavItem {
  to: string
  label: string
  icon: LucideIcon
}

// Each new admin section adds a line to its group here.
const NAV: { title: string; items: NavItem[] }[] = [
  {
    title: "Manage",
    items: [
      { to: "/admin/users", label: "Users", icon: UsersIcon },
      { to: "/admin/hosts", label: "Hosts", icon: ServerIcon },
      { to: "/admin/vms", label: "VMs", icon: MonitorIcon },
    ],
  },
  {
    title: "Billing",
    items: [
      { to: "/admin/billing", label: "Stripe", icon: CreditCardIcon },
      { to: "/admin/orders", label: "Orders", icon: ShoppingCartIcon },
      { to: "/admin/customers", label: "Customers", icon: ContactIcon },
      { to: "/admin/subscriptions", label: "Subscriptions", icon: RepeatIcon },
      { to: "/admin/invoices", label: "Invoices", icon: FileTextIcon },
      { to: "/admin/payments", label: "Payments", icon: BanknoteIcon },
      { to: "/admin/catalog", label: "Catalog", icon: PackageIcon },
    ],
  },
]

/**
 * The admin area's own shell, apart from the client app: a dark rack-panel
 * sidebar (a top bar on small screens) so it's never mistaken for the client
 * area, and a link back to it.
 */
export function AdminLayout() {
  return (
    <div className="flex min-h-svh flex-col lg:flex-row">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <aside className="flex shrink-0 flex-col bg-panel text-panel-foreground lg:sticky lg:top-0 lg:h-svh lg:w-60">
        <div className="flex h-14 items-center gap-3 px-4 lg:px-5">
          <Link
            to="/admin"
            className="rounded-md focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <Brand />
          </Link>
          <span className="rounded-sm border border-panel-line px-1.5 py-0.5 font-mono text-[0.6875rem] tracking-wider text-signal uppercase">
            Admin
          </span>
          <div className="ml-auto flex items-center gap-1 lg:hidden">
            <ThemeToggle />
            <UserMenu />
          </div>
        </div>
        <nav aria-label="Admin" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-1 lg:flex-col lg:pt-4">
          {NAV.map((group, i) => (
            <div key={group.title} className={cn("flex gap-1 lg:flex-col", i > 0 && "lg:mt-4")}>
              <p className="hidden px-2 pb-2 font-mono text-[0.6875rem] tracking-wider text-panel-muted uppercase lg:block">
                {group.title}
              </p>
              {group.items.map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  className={({ isActive }) =>
                    cn(
                      "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium whitespace-nowrap text-panel-foreground/80 transition-colors hover:bg-panel-line/60 hover:text-panel-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                      isActive && "bg-panel-line text-panel-foreground"
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <span
                        aria-hidden="true"
                        className={cn("size-1.5 rounded-full", isActive ? "bg-online" : "bg-panel-line")}
                      />
                      <Icon className="size-4" aria-hidden="true" />
                      {label}
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="hidden border-t border-panel-line p-3 lg:block">
          <Link
            to="/"
            className="flex items-center gap-2 rounded-md px-2.5 py-2 text-sm text-panel-muted transition-colors hover:bg-panel-line/60 hover:text-panel-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <ArrowLeftIcon className="size-4" aria-hidden="true" />
            Back to virtman
          </Link>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="hidden h-14 items-center justify-end gap-1 border-b bg-card px-6 lg:flex">
          <ThemeToggle />
          <UserMenu />
        </header>
        <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
          <Link
            to="/"
            className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground lg:hidden"
          >
            <ArrowLeftIcon className="size-4" aria-hidden="true" />
            Back to virtman
          </Link>
          <Outlet />
        </main>
      </div>
    </div>
  )
}

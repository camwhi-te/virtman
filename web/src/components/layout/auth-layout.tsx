import { Link, Outlet } from "react-router"

import { Brand } from "@/components/brand"
import { RackPanel, RackStrip } from "@/components/rack-panel"
import { ThemeToggle } from "@/components/theme-toggle"

/** Sign-in and register: the form on the left, the rack on the right. */
export function AuthLayout() {
  return (
    <div className="grid min-h-svh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <div className="flex flex-col">
        <RackStrip className="lg:hidden" />
        <header className="flex items-center justify-between px-6 py-5 sm:px-10">
          <Link to="/sign-in" className="rounded-md focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
            <Brand />
          </Link>
          <ThemeToggle />
        </header>
        <main id="main" className="flex flex-1 items-center px-6 pb-16 sm:px-10">
          <div className="w-full max-w-sm sm:ml-[8%]">
            <Outlet />
          </div>
        </main>
      </div>
      <div className="relative hidden items-center justify-center overflow-hidden bg-panel p-12 lg:flex">
        <RackPanel />
      </div>
    </div>
  )
}

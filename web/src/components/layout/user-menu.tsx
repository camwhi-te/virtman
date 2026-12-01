import { LogOutIcon, ShieldIcon, UserIcon } from "lucide-react"
import { Link, useNavigate } from "react-router"

import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { toast } from "@/components/ui/toast"
import { useCurrentUser, useSignOut } from "@/features/auth/api"

/** The avatar menu: account, the admin area (admins only), sign out. Shared by both layouts. */
export function UserMenu() {
  const { data: user } = useCurrentUser()
  const signOut = useSignOut()
  const navigate = useNavigate()
  if (!user) return null

  const handleSignOut = () =>
    signOut.mutate(undefined, {
      onSettled: () => {
        toast.add({ title: "Signed out", type: "success" })
        void navigate("/sign-in", { replace: true })
      },
    })

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="Account menu" />}>
        <Avatar className="size-7">
          <AvatarFallback className="bg-primary text-xs text-primary-foreground uppercase">
            {user.email[0]}
          </AvatarFallback>
        </Avatar>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="truncate">{user.email}</DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem render={<Link to="/account" />}>
            <UserIcon />
            Account
          </DropdownMenuItem>
          {user.role === "admin" ? (
            <DropdownMenuItem render={<Link to="/admin" />}>
              <ShieldIcon />
              Admin area
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onClick={handleSignOut} disabled={signOut.isPending}>
            <LogOutIcon />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

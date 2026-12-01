import { useNavigate } from "react-router"

import { AuthPage, AuthSwitch } from "@/features/auth/auth-page"
import { useReturnTo } from "@/features/auth/guards"
import { SignInForm } from "@/features/auth/sign-in-form"

export default function SignInPage() {
  const navigate = useNavigate()
  const returnTo = useReturnTo()
  return (
    <AuthPage
      title="Sign in"
      documentTitle="Sign in"
      description="Your hosts and virtual machines, in one console."
    >
      <SignInForm onSignedIn={() => void navigate(returnTo, { replace: true })} />
      <AuthSwitch prompt="New to virtman?" to="/register">
        Create an account
      </AuthSwitch>
    </AuthPage>
  )
}

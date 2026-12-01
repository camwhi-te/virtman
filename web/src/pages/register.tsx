import { useNavigate } from "react-router"

import { toast } from "@/components/ui/toast"
import { AuthPage, AuthSwitch } from "@/features/auth/auth-page"
import { RegisterForm } from "@/features/auth/register-form"

export default function RegisterPage() {
  const navigate = useNavigate()
  return (
    <AuthPage
      title="Create your account"
      documentTitle="Create an account"
      description="Sign up with your email address to get started."
    >
      <RegisterForm
        onRegistered={() => {
          toast.add({ title: "Account created", type: "success" })
          void navigate("/", { replace: true })
        }}
      />
      <AuthSwitch prompt="Already have an account?" to="/sign-in">
        Sign in
      </AuthSwitch>
    </AuthPage>
  )
}

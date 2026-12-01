import { EmailField, PasswordField } from "@/components/form/form-field"
import { FormAlert } from "@/components/form/form-alert"
import { SubmitButton } from "@/components/form/submit-button"
import { useSchemaForm } from "@/components/form/use-schema-form"
import { FieldGroup } from "@/components/ui/field"
import { useSignIn, type User } from "./api"
import { describeAuthError } from "./describe-error"
import { signInSchema } from "./schemas"

/** Email and password sign-in. Other methods (OAuth, security keys) sit beside it. */
export function SignInForm({ onSignedIn }: { onSignedIn: (user: User) => void }) {
  const signIn = useSignIn()
  const { errors, formProps } = useSchemaForm(signInSchema, (values) =>
    signIn.mutate(values, { onSuccess: ({ user }) => onSignedIn(user) })
  )

  return (
    <form {...formProps}>
      <FieldGroup>
        <FormAlert>
          {signIn.isError
            ? describeAuthError(signIn.error, "That email and password don't match an account.")
            : null}
        </FormAlert>
        <EmailField name="email" label="Email" autoComplete="username" className="h-10" error={errors.email} />
        <PasswordField
          name="password"
          label="Password"
          autoComplete="current-password"
          className="h-10"
          error={errors.password}
        />
        <SubmitButton pending={signIn.isPending} className="h-10">
          Sign in
        </SubmitButton>
      </FieldGroup>
    </form>
  )
}

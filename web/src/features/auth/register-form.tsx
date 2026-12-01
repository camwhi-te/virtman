import { Link } from "react-router"

import { EmailField, PasswordField } from "@/components/form/form-field"
import { FormAlert } from "@/components/form/form-alert"
import { SubmitButton } from "@/components/form/submit-button"
import { useSchemaForm } from "@/components/form/use-schema-form"
import { FieldGroup } from "@/components/ui/field"
import { ApiError } from "@/lib/api"
import { useRegister, type User } from "./api"
import { describeAuthError } from "./describe-error"
import { registerSchema } from "./schemas"

const EMAIL_TAKEN = "An account with this email already exists."

const isConflict = (error: unknown) => error instanceof ApiError && error.status === 409

export function RegisterForm({ onRegistered }: { onRegistered: (user: User) => void }) {
  const register = useRegister()
  const { errors, formProps } = useSchemaForm(registerSchema, (values, { setFieldError }) =>
    register.mutate(values, {
      onSuccess: ({ user }) => onRegistered(user),
      // A taken email belongs next to the email field, not above the form.
      onError: (error) => {
        if (isConflict(error)) setFieldError("email", EMAIL_TAKEN)
      },
    })
  )

  const emailError =
    errors.email === EMAIL_TAKEN ? (
      <>
        {EMAIL_TAKEN}{" "}
        <Link to="/sign-in" className="underline underline-offset-4">
          Sign in instead
        </Link>
      </>
    ) : (
      errors.email
    )

  return (
    <form {...formProps}>
      <FieldGroup>
        <FormAlert>
          {register.isError && !isConflict(register.error)
            ? describeAuthError(register.error, "Your session couldn't be started. Try signing in.")
            : null}
        </FormAlert>
        <EmailField name="email" label="Email" autoComplete="email" className="h-10" error={emailError} />
        <PasswordField
          name="password"
          label="Password"
          autoComplete="new-password"
          className="h-10"
          error={errors.password}
          description="At least 12 characters."
        />
        <SubmitButton pending={register.isPending} className="h-10">
          Create account
        </SubmitButton>
      </FieldGroup>
    </form>
  )
}

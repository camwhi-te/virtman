import { z } from "zod"

// Mirrors src/auth/auth.schemas.ts on the server.
const email = z
  .string()
  .trim()
  .min(1, "Enter your email address.")
  .pipe(z.email("Enter an email address like name@example.com."))

export const signInSchema = z.object({
  email,
  password: z.string().min(1, "Enter your password."),
})

export const registerSchema = z.object({
  email,
  password: z
    .string()
    .min(12, "Use at least 12 characters. A few unrelated words work well.")
    .max(1024, "Use at most 1024 characters."),
})

export type SignInInput = z.infer<typeof signInSchema>
export type RegisterInput = z.infer<typeof registerSchema>

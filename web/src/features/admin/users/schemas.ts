import { z } from "zod"

// Mirrors src/users/users.schemas.ts on the server.
const email = z
  .string()
  .trim()
  .min(1, "Enter an email address.")
  .pipe(z.email("Enter an email address like name@example.com."))

const password = z
  .string()
  .min(12, "Use at least 12 characters. A few unrelated words work well.")
  .max(1024, "Use at most 1024 characters.")

const role = z.enum(["user", "admin"])

export const createUserSchema = z.object({ email, password, role })

export const editUserSchema = z.object({ email, role: role.optional() })

export const setPasswordSchema = z
  .object({ password, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "The passwords don't match." })

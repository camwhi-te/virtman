import { z } from 'zod';
import { emailSchema, newPasswordSchema } from '../users/users.schemas.js';

export const registerSchema = z.object({
  email: emailSchema,
  password: newPasswordSchema,
});
export type Register = z.infer<typeof registerSchema>;

// No length rule at sign-in: passwords set under older rules must keep working.
export const signInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(4096),
});
export type SignIn = z.infer<typeof signInSchema>;

export const sessionIdSchema = z.string().min(1).max(128);

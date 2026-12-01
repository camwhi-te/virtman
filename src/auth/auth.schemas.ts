import { z } from 'zod';

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const registerSchema = z.object({
  email,
  // Length is the rule that matters (NIST SP 800-63B); no composition rules.
  password: z.string().min(12, 'Password must be at least 12 characters').max(1024),
});
export type Register = z.infer<typeof registerSchema>;

// No length rule at sign-in: passwords set under older rules must keep working.
export const signInSchema = z.object({
  email,
  password: z.string().min(1).max(4096),
});
export type SignIn = z.infer<typeof signInSchema>;

export const sessionIdSchema = z.string().min(1).max(128);

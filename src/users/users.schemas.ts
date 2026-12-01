import { z } from 'zod';
import { listQuerySchema } from '../common/list-query.js';
import { USER_ROLES } from './user.entity.js';

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

// Length is the rule that matters (NIST SP 800-63B); no composition rules.
export const newPasswordSchema = z.string().min(12, 'Password must be at least 12 characters').max(1024);

export const roleSchema = z.enum(USER_ROLES);

export const userIdSchema = z.uuid();

export const userListQuerySchema = listQuerySchema(['email', 'role', 'createdAt', 'updatedAt'], {
  sort: 'createdAt',
  order: 'desc',
}).extend({
  role: roleSchema.optional(),
  status: z.enum(['active', 'disabled']).optional(),
});
export type UserListQuery = z.infer<typeof userListQuerySchema>;

export const createUserSchema = z.object({
  email: emailSchema,
  password: newPasswordSchema,
  role: roleSchema.default('user'),
});
export type CreateUser = z.infer<typeof createUserSchema>;

export const updateUserSchema = z
  .object({
    email: emailSchema.optional(),
    role: roleSchema.optional(),
    disabled: z.boolean().optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, { message: 'Nothing to change' });
export type UpdateUser = z.infer<typeof updateUserSchema>;

export const setPasswordSchema = z.object({ password: newPasswordSchema });
export type SetPassword = z.infer<typeof setPasswordSchema>;

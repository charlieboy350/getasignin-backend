import { z } from 'zod';
import { emailSchema, nameSchema } from '../../lib/validate.js';

export const signupSchema = z.object({
  email: emailSchema,
  firstName: nameSchema('First name'),
  lastName: nameSchema('Last name'),
});

export const emailOnlySchema = z.object({ email: emailSchema });

export const verifyCodeSchema = z.object({
  email: emailSchema,
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'),
});

export const tokenSchema = z.object({ token: z.string().min(1, 'Token is required') });
export const refreshSchema = z.object({ refreshToken: z.string().min(1, 'Refresh token is required') });

export const updateProfileSchema = z.object({
  firstName: nameSchema('First name').optional(),
  lastName: nameSchema('Last name').optional(),
});

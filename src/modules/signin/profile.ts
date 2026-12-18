import { z } from 'zod';
import type { ProfileForm } from '../projects/projects.schemas.js';

const text = (label: string, max = 100) => z.string({ error: `${label} is required` }).trim().min(1, `${label} is required`).max(max, `${label} is too long`);

const isRealDate = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) && date < new Date();
};

const currentYear = () => new Date().getUTCFullYear();

// Builds the end user's profile form from the project's settings. Turned-on fields are required, except the avatar.
export function profileSchemaFor(form: ProfileForm) {
  const shape: Record<string, z.ZodType> = {};

  if (form.name === 'first_last') {
    shape.firstName = text('First name');
    shape.lastName = text('Last name');
  }
  if (form.name === 'full') shape.fullName = text('Full name', 200);
  if (form.gender) shape.gender = z.enum(['male', 'female', 'other', 'prefer_not_to_say'], 'Choose a gender option');
  if (form.dateOfBirth === 'year') {
    shape.dateOfBirth = z
      .string({ error: 'Birth year is required' })
      .regex(/^\d{4}$/, 'Enter your birth year like 1995')
      .refine((y) => Number(y) >= 1900 && Number(y) <= currentYear(), 'Enter a valid birth year');
  }
  if (form.dateOfBirth === 'day_month_year') {
    shape.dateOfBirth = z
      .string({ error: 'Date of birth is required' })
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter your date of birth')
      .refine(isRealDate, 'Enter a valid date of birth');
  }
  if (form.mobileNumber) {
    shape.mobileNumber = z
      .string({ error: 'Mobile number is required' })
      .transform((v) => v.replace(/[\s()-]/g, ''))
      .pipe(z.string().regex(/^\+[1-9]\d{6,14}$/, 'Enter your mobile number with country code, like +923001234567'));
  }
  if (form.avatar) shape.avatarUrl = z.url({ protocol: /^https$/, error: 'Avatar must be an https image URL' }).optional();

  return z.object(shape);
}

export type ProfileInput = {
  firstName?: string;
  lastName?: string;
  fullName?: string;
  gender?: string;
  dateOfBirth?: string;
  mobileNumber?: string;
  avatarUrl?: string;
};

export interface EndUserProfileColumns {
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
  gender: string | null;
  date_of_birth: string | null;
  mobile_number: string | null;
  avatar_url: string | null;
}

export function missingProfileFields(form: ProfileForm, user: EndUserProfileColumns) {
  const missing: string[] = [];
  if (form.name === 'first_last' && (!user.first_name || !user.last_name)) missing.push('firstName', 'lastName');
  if (form.name === 'full' && !user.full_name) missing.push('fullName');
  if (form.gender && !user.gender) missing.push('gender');
  if (form.dateOfBirth === 'year' && !/^\d{4}$/.test(user.date_of_birth ?? '')) missing.push('dateOfBirth');
  if (form.dateOfBirth === 'day_month_year' && !/^\d{4}-\d{2}-\d{2}$/.test(user.date_of_birth ?? '')) missing.push('dateOfBirth');
  if (form.mobileNumber && !user.mobile_number) missing.push('mobileNumber');
  return missing;
}

export const toProfileColumns = (input: ProfileInput) => ({
  ...(input.firstName !== undefined && { first_name: input.firstName }),
  ...(input.lastName !== undefined && { last_name: input.lastName }),
  ...(input.fullName !== undefined && { full_name: input.fullName }),
  ...(input.gender !== undefined && { gender: input.gender }),
  ...(input.dateOfBirth !== undefined && { date_of_birth: input.dateOfBirth }),
  ...(input.mobileNumber !== undefined && { mobile_number: input.mobileNumber }),
  ...(input.avatarUrl !== undefined && { avatar_url: input.avatarUrl }),
});

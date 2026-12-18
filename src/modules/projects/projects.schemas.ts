import { z } from 'zod';

export const BUSINESS_TYPES = [
  'saas',
  'ecommerce',
  'education',
  'healthcare',
  'finance',
  'media',
  'travel',
  'real_estate',
  'nonprofit',
  'government',
  'agency',
  'other',
] as const;

const BLOCKED_BUSINESS_TYPES = ['gambling', 'betting', 'casino'];

export const businessTypeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .refine((value) => !BLOCKED_BUSINESS_TYPES.includes(value), {
    message: 'Gambling businesses are not allowed on Get a Signin',
  })
  .pipe(z.enum(BUSINESS_TYPES, 'Choose a business type from the list'));

const optionalUrl = (label: string) =>
  z.union([z.url({ protocol: /^https?$/, error: `${label} must be a valid http(s) URL` }), z.null()]);

export const brandingSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(80, 'Title is too long'),
  themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Theme color must be a hex color like #2563EB'),
  logoUrl: optionalUrl('Logo URL'),
  privacyUrl: optionalUrl('Privacy policy URL'),
  termsUrl: optionalUrl('Terms URL'),
});

// The Get a Signin button (passwordless, email verified once) is always shown on top,
// so at least one method is always on. Social providers are optional extras below it.
export const signinSettingsSchema = z.object({
  providers: z.object({
    google: z.boolean(),
    github: z.boolean(),
    meta: z.boolean(),
  }),
  captcha: z.enum(['none', 'turnstile', 'recaptcha']),
  twoFactor: z.enum(['off', 'optional', 'required']),
  passkeys: z.boolean(),
});

export const profileFormSchema = z.object({
  name: z.enum(['off', 'first_last', 'full']),
  gender: z.boolean(),
  dateOfBirth: z.enum(['off', 'year', 'day_month_year']),
  mobileNumber: z.boolean(),
  avatar: z.boolean(),
  geolocation: z.boolean(),
});

export type Branding = z.infer<typeof brandingSchema>;
export type SigninSettings = z.infer<typeof signinSettingsSchema>;
export type ProfileForm = z.infer<typeof profileFormSchema>;

export const defaultBranding = (projectName: string): Branding => ({
  title: projectName,
  themeColor: '#2563EB',
  logoUrl: null,
  privacyUrl: null,
  termsUrl: null,
});

export const defaultSigninSettings: SigninSettings = {
  providers: { google: false, github: false, meta: false },
  captcha: 'none',
  twoFactor: 'off',
  passkeys: false,
};

export const defaultProfileForm: ProfileForm = {
  name: 'first_last',
  gender: false,
  dateOfBirth: 'off',
  mobileNumber: false,
  avatar: false,
  geolocation: false,
};

export const projectNameSchema = z.string().trim().min(2, 'Project name must be at least 2 characters').max(120);

export const createProjectSchema = z.object({
  name: projectNameSchema,
  businessType: businessTypeSchema,
});

export const updateProjectSchema = z.object({
  name: projectNameSchema.optional(),
  businessType: businessTypeSchema.optional(),
});

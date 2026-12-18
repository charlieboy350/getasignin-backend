import { z } from 'zod';

export const environmentSchema = z.enum(['sandbox', 'live'], 'Environment must be sandbox or live');

const hostnamePattern = /^(localhost|([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})$/;

// Accepts "example.com", "https://example.com/" or "Example.com" and keeps only the hostname.
export const domainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .transform((value) => value.replace(/^https?:\/\//, '').replace(/[/:].*$/, ''))
  .refine((value) => hostnamePattern.test(value), 'Enter a valid domain like example.com');

export const updateAppSchema = z.object({
  allowedDomain: domainSchema.optional(),
  redirectUrl: z.url({ protocol: /^https?$/, error: 'Redirect URL must be a valid http(s) URL' }).optional(),
  isEnabled: z.boolean().optional(),
});

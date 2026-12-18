import { env, isProduction } from '../config/env.js';
import { badRequest, HttpError } from './errors.js';

export type CaptchaProvider = 'none' | 'turnstile' | 'recaptcha';

const providers = {
  turnstile: {
    url: 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    siteKey: () => env.TURNSTILE_SITE_KEY,
    secret: () => env.TURNSTILE_SECRET_KEY,
  },
  recaptcha: {
    url: 'https://www.google.com/recaptcha/api/siteverify',
    siteKey: () => env.RECAPTCHA_SITE_KEY,
    secret: () => env.RECAPTCHA_SECRET_KEY,
  },
};

export const captchaSiteKey = (provider: CaptchaProvider) => (provider === 'none' ? null : providers[provider].siteKey() ?? null);

export const captcha = {
  async verify(provider: CaptchaProvider, token: string | undefined, ip?: string) {
    if (provider === 'none') return;
    const { url, secret } = providers[provider];

    if (!secret()) {
      if (isProduction) throw new HttpError(503, 'CAPTCHA_NOT_CONFIGURED', 'Captcha is not set up yet');
      return;
    }
    if (!token) throw badRequest('CAPTCHA_REQUIRED', 'Please complete the captcha');

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: secret()!, response: token, ...(ip && { remoteip: ip }) }),
    });
    const result = (await res.json()) as { success: boolean };
    if (!result.success) throw badRequest('CAPTCHA_FAILED', 'Captcha check failed, please try again');
  },
};

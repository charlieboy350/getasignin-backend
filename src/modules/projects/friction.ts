import type { ProfileForm, SigninSettings } from './projects.schemas.js';

// Scores how hard the sign-up form is for end users ("irritation") against how safe it is ("security").
// Both are 0 to 100. The dashboard draws them as two graphs so customers can find a good balance.

interface Factor {
  label: string;
  security: number;
  irritation: number;
}

function signinFactors(settings: SigninSettings): Factor[] {
  const factors: Factor[] = [{ label: 'Passwordless email verification', security: 40, irritation: 10 }];

  const socialCount = Object.values(settings.providers).filter(Boolean).length;
  if (socialCount) factors.push({ label: `${socialCount} social sign-in option(s)`, security: 0, irritation: socialCount * 3 });

  if (settings.captcha === 'turnstile') factors.push({ label: 'Cloudflare Turnstile', security: 10, irritation: 3 });
  if (settings.captcha === 'recaptcha') factors.push({ label: 'Google reCAPTCHA', security: 10, irritation: 10 });

  if (settings.twoFactor === 'optional') factors.push({ label: 'Optional 2FA', security: 10, irritation: 4 });
  if (settings.twoFactor === 'required') factors.push({ label: 'Required 2FA', security: 30, irritation: 25 });

  if (settings.passkeys) factors.push({ label: 'Passkeys', security: 15, irritation: 2 });
  return factors;
}

function profileFactors(form: ProfileForm): Factor[] {
  const factors: Factor[] = [];
  if (form.name === 'first_last') factors.push({ label: 'First and last name', security: 0, irritation: 5 });
  if (form.name === 'full') factors.push({ label: 'Full name', security: 0, irritation: 4 });
  if (form.gender) factors.push({ label: 'Gender', security: 0, irritation: 4 });
  if (form.dateOfBirth === 'year') factors.push({ label: 'Birth year', security: 0, irritation: 3 });
  if (form.dateOfBirth === 'day_month_year') factors.push({ label: 'Full date of birth', security: 0, irritation: 6 });
  if (form.mobileNumber) factors.push({ label: 'Mobile number', security: 3, irritation: 9 });
  if (form.avatar) factors.push({ label: 'Profile picture', security: 0, irritation: 7 });
  if (form.geolocation) factors.push({ label: 'Location permission', security: 5, irritation: 8 });
  return factors;
}

const clamp = (value: number) => Math.max(0, Math.min(100, value));

export function scoreForm(settings: SigninSettings, form: ProfileForm) {
  const factors = [...signinFactors(settings), ...profileFactors(form)];
  return {
    security: clamp(factors.reduce((sum, f) => sum + f.security, 0)),
    irritation: clamp(factors.reduce((sum, f) => sum + f.irritation, 0)),
    factors,
  };
}

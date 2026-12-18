import { env } from '../../config/env.js';
import { HttpError } from '../../lib/errors.js';

export const GOOGLE_CALLBACK_PATH = '/api/v1/public/oauth/google/callback';
const callbackUrl = () => `${env.API_URL}${GOOGLE_CALLBACK_PATH}`;

export interface GoogleProfile {
  sub: string;
  email: string;
  emailVerified: boolean;
  givenName?: string;
  familyName?: string;
  name?: string;
  picture?: string;
}

export const isGoogleConfigured = () => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

function assertConfigured() {
  if (!isGoogleConfigured()) {
    throw new HttpError(503, 'GOOGLE_NOT_CONFIGURED', 'Google sign-in is not set up yet');
  }
}

export function googleAuthUrl(state: string) {
  assertConfigured();
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    redirect_uri: callbackUrl(),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

export const google = {
  async fetchProfile(code: string): Promise<GoogleProfile> {
    assertConfigured();
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID!,
        client_secret: env.GOOGLE_CLIENT_SECRET!,
        redirect_uri: callbackUrl(),
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenRes.ok) throw new HttpError(502, 'GOOGLE_ERROR', 'Google sign-in failed, please try again');
    const { access_token } = (await tokenRes.json()) as { access_token: string };

    const userRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${access_token}` },
    });
    if (!userRes.ok) throw new HttpError(502, 'GOOGLE_ERROR', 'Google sign-in failed, please try again');
    const user = (await userRes.json()) as Record<string, string | boolean>;

    return {
      sub: String(user.sub),
      email: String(user.email).toLowerCase(),
      emailVerified: user.email_verified === true,
      givenName: user.given_name as string | undefined,
      familyName: user.family_name as string | undefined,
      name: user.name as string | undefined,
      picture: user.picture as string | undefined,
    };
  },
};
